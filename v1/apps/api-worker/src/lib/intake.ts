/**
 * 收票回执：谁在什么时候、通过哪个渠道、收到了什么。
 *
 * 与 invoice_files 分开：文件只在真正落到对象存储时存在，而失败尝试、
 * 邮件元数据、客户链接上传都要留痕。回执是「共同事实」，不是文件索引。
 */

import { currentMonth } from "./pack";
import { nowIso } from "./time";

export type IntakeStatus = "received" | "recognized" | "needs_review" | "failed" | "skipped";
export type IntakeChannel = "email" | "upload" | "link";

export interface RecordIntakeInput {
  userId: string;
  projectId: string;
  channel: IntakeChannel;
  linkId?: string | null;
  status?: IntakeStatus;
  originalName?: string | null;
  contentKind?: string | null;
  fileHash?: string | null;
  messageId?: string | null;
  fromAddr?: string | null;
  subject?: string | null;
}

export interface IntakeSummary {
  month: string;
  total: number;
  counts: Record<IntakeStatus, number>;
  recent: Array<{
    id: string;
    channel: string;
    status: string;
    original_name: string | null;
    content_kind: string | null;
    created_at: string;
    record_id: string | null;
    file_id: string | null;
    error_code: string | null;
  }>;
}

const EMPTY_COUNTS = (): Record<IntakeStatus, number> => ({
  received: 0,
  recognized: 0,
  needs_review: 0,
  failed: 0,
  skipped: 0,
});

/** SHA-256 十六进制，用于文件级去重（同一张图重复上传不重复 OCR/扣分） */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** 写一条「已收到」回执，返回 id；后续用 finishIntake 更新结果 */
export async function recordIntake(db: D1Database, input: RecordIntakeInput): Promise<string> {
  const id = crypto.randomUUID();
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO intake_receipts
         (id, user_id, project_id, link_id, channel, status, original_name,
          content_kind, file_hash, message_id, from_addr, subject, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      input.userId,
      input.projectId,
      input.linkId ?? null,
      input.channel,
      input.status ?? "received",
      input.originalName ?? null,
      input.contentKind ?? null,
      input.fileHash ?? null,
      input.messageId ?? null,
      input.fromAddr ?? null,
      input.subject ?? null,
      ts,
      ts
    )
    .run();
  return id;
}

/** 识别完成后更新回执；errorCode 只存内部码，不把整段异常写进库 */
export async function finishIntake(
  db: D1Database,
  id: string,
  patch: {
    status: IntakeStatus;
    fileId?: string | null;
    recordId?: string | null;
    errorCode?: string | null;
  }
): Promise<void> {
  await db
    .prepare(
      `UPDATE intake_receipts
       SET status = ?, file_id = ?, record_id = ?, error_code = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      patch.status,
      patch.fileId ?? null,
      patch.recordId ?? null,
      patch.errorCode ?? null,
      nowIso(),
      id
    )
    .run();
}

/** 同一项目里是否已经收过这个文件；命中则跳过 OCR 与扣分 */
export async function findFileByHash(
  db: D1Database,
  userId: string,
  projectId: string,
  fileHash: string
): Promise<{ id: string; file_key: string } | null> {
  if (!fileHash) return null;
  return db
    .prepare(
      `SELECT id, file_key FROM invoice_files
       WHERE user_id = ? AND project_id = ? AND file_hash = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(userId, projectId, fileHash)
    .first<{ id: string; file_key: string }>();
}

/** 项目页回执卡：本月计数 + 最近 10 条 */
export async function summarizeIntake(
  db: D1Database,
  userId: string,
  projectId: string,
  month: string = currentMonth()
): Promise<IntakeSummary> {
  const counts = EMPTY_COUNTS();
  const { results } = await db
    .prepare(
      `SELECT status, COUNT(*) AS n
       FROM intake_receipts
       WHERE user_id = ? AND project_id = ? AND substr(created_at, 1, 7) = ?
       GROUP BY status`
    )
    .bind(userId, projectId, month)
    .all<{ status: string; n: number }>();

  let total = 0;
  for (const row of results ?? []) {
    const n = Number(row.n ?? 0);
    if (row.status in counts) counts[row.status as IntakeStatus] = n;
    total += n;
  }

  const { results: recent } = await db
    .prepare(
      `SELECT id, channel, status, original_name, content_kind, created_at,
              record_id, file_id, error_code
       FROM intake_receipts
       WHERE user_id = ? AND project_id = ? AND substr(created_at, 1, 7) = ?
       ORDER BY created_at DESC
       LIMIT 10`
    )
    .bind(userId, projectId, month)
    .all<IntakeSummary["recent"][number]>();

  return { month, total, counts, recent: recent ?? [] };
}

/** 把 ingest 结果映射为回执状态；调用方只关心成功/待确认/失败/跳过四类 */
export function intakeStatusOf(
  status: "created" | "skipped" | "failed" | "needs_review"
): IntakeStatus {
  if (status === "created") return "recognized";
  if (status === "needs_review") return "needs_review";
  if (status === "failed") return "failed";
  return "skipped";
}

/** 最近 N 天某链接的收票数；用于公开链接的每日/累计上限 */
export async function countLinkReceipts(
  db: D1Database,
  linkId: string,
  sinceIso?: string
): Promise<number> {
  const row = sinceIso
    ? await db
        .prepare("SELECT COUNT(*) AS n FROM intake_receipts WHERE link_id = ? AND created_at >= ?")
        .bind(linkId, sinceIso)
        .first<{ n: number }>()
    : await db
        .prepare("SELECT COUNT(*) AS n FROM intake_receipts WHERE link_id = ?")
        .bind(linkId)
        .first<{ n: number }>();
  return Number(row?.n ?? 0);
}
