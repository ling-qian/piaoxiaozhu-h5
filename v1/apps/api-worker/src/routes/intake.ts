/**
 * 收票进度与客户链接（登录态）。
 *
 * 链接只暴露「收到了几份、还缺几笔、每份的状态」，不暴露金额与原图。
 * 令牌 32 字节 hex，默认 90 天有效，可随时撤销。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { IntakeLinkRow, UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import { summarizeIntake } from "../lib/intake";
import { currentMonth } from "../lib/pack";
import { nowIso } from "../lib/time";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

const LINK_TTL_DAYS = 90;

async function assertProject(db: D1Database, projectId: string, userId: string) {
  const row = await db
    .prepare("SELECT id, name, currency FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, userId)
    .first<{ id: string; name: string; currency: string | null }>();
  if (!row) throw notFound("Project not found");
  return row;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function activeLink(
  db: D1Database,
  projectId: string,
  userId: string
): Promise<IntakeLinkRow | null> {
  return db
    .prepare(
      `SELECT * FROM intake_links
       WHERE project_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(projectId, userId, nowIso())
    .first<IntakeLinkRow>();
}

router.get("/projects/:projectId/intake-summary", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  await assertProject(c.env.DB, projectId, u.id);

  const month = c.req.query("month") || currentMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest("month 格式应为 YYYY-MM");

  const summary = await summarizeIntake(c.env.DB, u.id, projectId, month);
  const link = await activeLink(c.env.DB, projectId, u.id);

  return c.json({
    ...summary,
    link: link
      ? {
          id: link.id,
          token: link.token,
          label: link.label,
          expires_at: link.expires_at,
          created_at: link.created_at,
        }
      : null,
  });
});

router.post("/projects/:projectId/intake-links", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  await assertProject(c.env.DB, projectId, u.id);

  const body = await c.req.json<any>().catch(() => ({}));
  const rotate = Boolean(body?.rotate);

  const existing = await activeLink(c.env.DB, projectId, u.id);
  if (existing && !rotate) return c.json(existing);

  const ts = nowIso();
  if (existing) {
    await c.env.DB.prepare(
      "UPDATE intake_links SET revoked_at = ? WHERE project_id = ? AND user_id = ? AND revoked_at IS NULL"
    )
      .bind(ts, projectId, u.id)
      .run();
  }

  const id = crypto.randomUUID();
  const token = newToken();
  const expiresAt = new Date(Date.now() + LINK_TTL_DAYS * 86_400_000).toISOString();
  const label = body?.label ? String(body.label).slice(0, 100) : null;

  await c.env.DB.prepare(
    `INSERT INTO intake_links
       (id, token, user_id, project_id, label, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, token, u.id, projectId, label, expiresAt, ts)
    .run();

  return c.json(
    {
      id,
      token,
      label,
      expires_at: expiresAt,
      created_at: ts,
    },
    201
  );
});

router.delete("/intake-links/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Link not found");

  const owned = await c.env.DB.prepare(
    "SELECT id FROM intake_links WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Link not found");

  await c.env.DB.prepare("UPDATE intake_links SET revoked_at = ? WHERE id = ?")
    .bind(nowIso(), id)
    .run();

  return c.body(null, 204);
});

export default router;
