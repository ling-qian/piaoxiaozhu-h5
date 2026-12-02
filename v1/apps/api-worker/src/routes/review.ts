/**
 * 低置信度复核队列。
 *
 * 只处理「本项目的未处理记录」；确认/忽略都不改金额，
 * 只是把记录从队列里移走，避免每次打开项目都重复看同一条。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import { loadReviewQueue, bulkReviewRecords, type ReviewAction } from "../lib/review";
import { nowIso } from "../lib/time";
import { assertProject } from "./pack";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

router.get("/projects/:projectId/review-queue", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const rawLimit = c.req.query("limit");
  const limit = rawLimit === undefined ? 200 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw badRequest("limit 应为 1–500 的整数");
  }

  await assertProject(c.env.DB, projectId, u.id);
  return c.json(await loadReviewQueue(c.env.DB, u.id, projectId, limit));
});

router.post("/projects/:projectId/review-queue/bulk", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  await assertProject(c.env.DB, projectId, u.id);

  const body = await c.req.json<any>().catch(() => ({}));
  const action = String(body?.action ?? "");
  if (action !== "confirm" && action !== "ignore") {
    throw badRequest("action 应为 confirm 或 ignore");
  }
  const ids = Array.isArray(body?.ids)
    ? body.ids.map((v: unknown) => String(v)).filter((v: string) => isUuid(v))
    : [];
  if (ids.length === 0) throw badRequest("ids 不能为空");

  const changed = await bulkReviewRecords(
    c.env.DB,
    u.id,
    projectId,
    ids,
    action as ReviewAction,
    nowIso()
  );
  return c.json({ ok: true, changed });
});

export default router;
