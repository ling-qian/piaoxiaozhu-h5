/**
 * 收票回执（网页上传用）。
 *
 * 邮件与客户链接在 Worker 内部直接写回执；网页上传走 Next server action，
 * 所以需要这两个登录态接口来创建「已收到」并回写识别结果。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import { finishIntake, recordIntake, type IntakeStatus } from "../lib/intake";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

const VALID_STATUS = new Set<IntakeStatus>([
  "received",
  "recognized",
  "needs_review",
  "failed",
  "skipped",
]);

async function assertProjectOwner(db: D1Database, projectId: string, userId: string) {
  const row = await db
    .prepare("SELECT id FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, userId)
    .first<{ id: string }>();
  if (!row) throw notFound("Project not found");
}

router.post("/receipts", async (c) => {
  const u = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));

  const projectId = String(body?.project_id ?? "");
  if (!isUuid(projectId)) throw notFound("Project not found");
  await assertProjectOwner(c.env.DB, projectId, u.id);

  const id = await recordIntake(c.env.DB, {
    userId: u.id,
    projectId,
    channel: "upload",
    status: "received",
    originalName: body?.original_name ? String(body.original_name).slice(0, 200) : null,
    contentKind: body?.content_kind ? String(body.content_kind).slice(0, 20) : null,
  });

  return c.json({ id, status: "received" }, 201);
});

router.patch("/receipts/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Receipt not found");

  const owned = await c.env.DB.prepare(
    "SELECT id FROM intake_receipts WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Receipt not found");

  const body = await c.req.json<any>().catch(() => ({}));
  const status = String(body?.status ?? "");
  if (!VALID_STATUS.has(status as IntakeStatus)) {
    throw badRequest("status 不合法");
  }

  await finishIntake(c.env.DB, id, {
    status: status as IntakeStatus,
    fileId: body?.file_id && isUuid(String(body.file_id)) ? String(body.file_id) : null,
    recordId: body?.record_id && isUuid(String(body.record_id)) ? String(body.record_id) : null,
    errorCode: body?.error_code ? String(body.error_code).slice(0, 100) : null,
  });

  return c.json({ id, status });
});

export default router;
