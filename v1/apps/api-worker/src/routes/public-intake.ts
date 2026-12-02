/**
 * 客户免登录收票页接口。
 *
 * 只凭链接令牌访问：不登录、不注册、不装 App。
 * 页面只拿到「收到了几份、还缺几笔、每份状态」，拿不到金额、原图与 raw_text。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, notFound, paymentRequired, tooManyRequests } from "../lib/http";
import {
  countLinkReceipts,
  findFileByHash,
  finishIntake,
  intakeStatusOf,
  recordIntake,
  sha256Hex,
  summarizeIntake,
} from "../lib/intake";
import { ingestReceiptImage, ingestReceiptPdf } from "../lib/inbound";
import { currentMonth } from "../lib/pack";
import { nowIso } from "../lib/time";

const router = new Hono<{ Bindings: Env }>();

const MAX_BYTES = 15 * 1024 * 1024;
const DAILY_LIMIT = 20;
const TOTAL_LIMIT = 100;

interface TokenRow {
  id: string;
  user_id: string;
  project_id: string;
  project_name: string;
  expires_at: string;
  revoked_at: string | null;
}

async function findByToken(db: D1Database, token: string): Promise<TokenRow | null> {
  if (!/^[0-9a-f]{32,128}$/.test(token)) return null;
  return db
    .prepare(
      `SELECT l.id, l.user_id, l.project_id, p.name AS project_name,
              l.expires_at, l.revoked_at
       FROM intake_links l
       JOIN projects p ON p.id = l.project_id
       WHERE l.token = ?`
    )
    .bind(token)
    .first<TokenRow>();
}

function assertActive(link: TokenRow | null): TokenRow {
  if (!link) throw notFound("Link not found");
  if (link.revoked_at) throw notFound("Link not found");
  if (new Date(link.expires_at).getTime() <= Date.now()) throw notFound("Link expired");
  return link;
}

function kindOf(name: string, type: string): "image" | "pdf" | null {
  const mime = type.toLowerCase().trim();
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (
    mime === "image/jpeg" ||
    mime === "image/jpg" ||
    mime === "image/png" ||
    mime === "image/webp" ||
    mime === "image/heic" ||
    mime === "image/heif" ||
    /\.(jpe?g|png|webp|heic|heif)$/i.test(name)
  ) {
    return "image";
  }
  return null;
}

async function outstandingCount(
  db: D1Database,
  userId: string,
  projectId: string
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM invoice_records
       WHERE project_id = ? AND user_id = ? AND direction <> 'income'
         AND COALESCE(invoice_status, 'normal') <> 'red'
         AND COALESCE(invoice_no, '') = ''
         AND COALESCE(invoice_code, '') = ''
         AND file_id IS NULL`
    )
    .bind(projectId, userId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

router.get("/public/intake/:token", async (c) => {
  const link = assertActive(await findByToken(c.env.DB, c.req.param("token")));

  await c.env.DB.prepare("UPDATE intake_links SET last_used_at = ? WHERE id = ?")
    .bind(nowIso(), link.id)
    .run();

  const month = c.req.query("month") || currentMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest("month 格式应为 YYYY-MM");

  const summary = await summarizeIntake(c.env.DB, link.user_id, link.project_id, month);

  return c.json({
    project_name: link.project_name,
    month,
    total: summary.total,
    counts: summary.counts,
    recent: summary.recent,
    outstanding_count: await outstandingCount(c.env.DB, link.user_id, link.project_id),
    expires_at: link.expires_at,
  });
});

router.post("/public/intake/:token/upload", async (c) => {
  const link = assertActive(await findByToken(c.env.DB, c.req.param("token")));

  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw badRequest("缺少 file 字段");
  if (file.size <= 0) throw badRequest("文件内容为空");
  if (file.size > MAX_BYTES) throw badRequest("文件超过 15MB 上限");

  const name = file.name || "upload";
  const kind = kindOf(name, file.type || "");
  if (!kind) throw badRequest("只支持 JPG/PNG/WebP/HEIC 图片或 PDF");

  const bytes = await file.arrayBuffer();
  const fileHash = await sha256Hex(bytes);

  // 同一项目已收过同一文件：直接告诉客户「这张已经收到」，不重复识别/扣分
  const existing = await findFileByHash(c.env.DB, link.user_id, link.project_id, fileHash);
  if (existing) {
    const receiptId = await recordIntake(c.env.DB, {
      userId: link.user_id,
      projectId: link.project_id,
      linkId: link.id,
      channel: "link",
      status: "skipped",
      originalName: name,
      contentKind: kind,
      fileHash,
    });
    await finishIntake(c.env.DB, receiptId, {
      status: "skipped",
      fileId: existing.id,
      errorCode: "duplicate_file",
    });
    return c.json({ status: "duplicate", receipt_id: receiptId, record_id: null });
  }

  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  if ((await countLinkReceipts(c.env.DB, link.id, dayAgo)) >= DAILY_LIMIT) {
    throw tooManyRequests("这个收票链接今天已经收满了，请联系会计明天再试");
  }
  if ((await countLinkReceipts(c.env.DB, link.id)) >= TOTAL_LIMIT) {
    throw tooManyRequests("这个收票链接已达到上限，请联系会计重新生成");
  }

  const user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(link.user_id)
    .first<UserRow>();
  if (!user) throw notFound("Project not found");

  const receiptId = await recordIntake(c.env.DB, {
    userId: link.user_id,
    projectId: link.project_id,
    linkId: link.id,
    channel: "link",
    status: "received",
    originalName: name,
    contentKind: kind,
    fileHash,
  });

  const actual =
    kind === "pdf"
      ? await ingestReceiptPdf(c.env, user, link.project_id, bytes, name, file.type || "", "link")
      : await ingestReceiptImage(c.env, user, link.project_id, bytes, name, file.type || "", "link");

  await finishIntake(c.env.DB, receiptId, {
    status: intakeStatusOf(actual.status),
    fileId: actual.fileId,
    recordId: actual.recordId,
    errorCode: actual.reason,
  });

  await c.env.DB.prepare("UPDATE intake_links SET last_used_at = ? WHERE id = ?")
    .bind(nowIso(), link.id)
    .run();

  if (actual.status === "skipped" && actual.reason === "no_points") {
    throw paymentRequired("收票链接暂时无法识别，请联系会计充值后再试");
  }

  return c.json({
    status: actual.status === "created" ? "recognized" : actual.status,
    receipt_id: receiptId,
    record_id: actual.recordId ?? null,
    error_code: actual.reason ?? null,
  });
});

export default router;
