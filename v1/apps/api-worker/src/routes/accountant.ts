/**
 * 会计工作台：名下客户列表 + 只读交付包。
 *
 * ## 为什么只注册 GET
 *
 * 会计是只读角色。账号本身没有项目，写接口天然写不进去，但这不足以当作边界——
 * 以后加接口时很容易忘。这里只注册 GET，再叠一层 requireAccountant，
 * 让「会计能写」在路由层就不存在，而不是靠上层记得拦。
 *
 * ## 客户从哪来
 *
 * 只认注册归因 referrals.partner_code：会计把码给客户，客户从码进来注册。
 * 客户先注册、后来才找会计的不会出现在这里——页面空态会明说这一局限。
 */
import { Hono } from "hono";
import type { Context } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { maskEmail, qbCsvRows, sortClients, type AccountantClient } from "../lib/accountant";
import { badRequest, forbidden, isUuid, notFound } from "../lib/http";
import {
  buildPack,
  currentMonth,
  isMonthKey,
  monthRecords,
  previousMonth,
  renderPackCsv,
} from "../lib/pack";
import { nowIso } from "../lib/time";
import { loadRecords, resolveMonth } from "./pack";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

interface ClientRow {
  user_id: string;
  nickname: string | null;
  email: string | null;
  joined_at: string;
  project_id: string | null;
  project_name: string | null;
  currency: string | null;
  project_created_at: string | null;
}

interface ProjectStatRow {
  project_id: string;
  record_count: number;
  expense_total: number;
}

interface LatestMonthRow {
  project_id: string;
  latest_month: string | null;
}

interface ShareRow {
  project_id: string;
  share_token: string;
}

function requireAccountant(u: UserRow): void {
  if ((u.role ?? "owner") !== "accountant") throw forbidden("仅会计账号可用");
}

/** 已认领且仍在合作中的伙伴。没绑定的人看到的是绑定表单，不是空工作台 */
async function myPartner(db: D1Database, userId: string) {
  const row = await db
    .prepare("SELECT code, name FROM partners WHERE user_id = ? AND status = 'active'")
    .bind(userId)
    .first<{ code: string; name: string }>();
  if (!row) throw forbidden("账号尚未绑定合作会计");
  return row;
}

/** 客户必须是用这个码注册的，否则一律 404：不暴露「这个人存不存在」 */
async function assertClient(db: D1Database, clientUserId: string, partnerCode: string) {
  const row = await db
    .prepare("SELECT user_id FROM referrals WHERE user_id = ? AND partner_code = ?")
    .bind(clientUserId, partnerCode)
    .first<{ user_id: string }>();
  if (!row) throw notFound("Client not found");
  return row;
}

/** 项目归属再校验一次：客户名下也未必是这个项目 */
async function assertClientProject(db: D1Database, projectId: string, clientUserId: string) {
  const row = await db
    .prepare("SELECT id, name, currency FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, clientUserId)
    .first<{ id: string; name: string; currency: string | null }>();
  if (!row) throw notFound("Project not found");
  return row;
}

/** 列表默认当前月；交付包默认该客户最近有数据的月份，避免一打开就是空月份 */
function listMonth(raw: string | undefined | null): string {
  if (!raw) return currentMonth();
  if (!isMonthKey(raw)) throw badRequest("month 格式应为 YYYY-MM");
  return raw;
}

function sharePath(token: string, code: string): string {
  return `/share/${token}?ref=${encodeURIComponent(code)}`;
}

router.get("/accountant/clients", async (c) => {
  const u = c.get("user");
  requireAccountant(u);
  const partner = await myPartner(c.env.DB, u.id);
  const month = listMonth(c.req.query("month"));

  const { results: rows } = await c.env.DB.prepare(
    `SELECT u.id AS user_id, u.nickname, u.email, u.created_at AS joined_at,
            p.id AS project_id, p.name AS project_name, p.currency,
            p.created_at AS project_created_at
       FROM referrals r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN projects p ON p.user_id = u.id
      WHERE r.partner_code = ?
      ORDER BY u.created_at ASC, p.created_at ASC`
  )
    .bind(partner.code)
    .all<ClientRow>();

  const byUser = new Map<string, AccountantClient>();
  for (const row of rows ?? []) {
    let client = byUser.get(row.user_id);
    if (!client) {
      client = {
        user_id: row.user_id,
        name: (row.nickname ?? "").trim() || "客户",
        email: maskEmail(row.email),
        joined_at: row.joined_at,
        projects: [],
      };
      byUser.set(row.user_id, client);
    }
    // LEFT JOIN 的客户可能一个项目都没有
    if (row.project_id) {
      client.projects.push({
        id: row.project_id,
        name: row.project_name ?? "",
        currency: row.currency ?? "USD",
        latest_month: null,
        record_count: 0,
        expense_total: 0,
        has_share: false,
        share_path: null,
        created_at: row.project_created_at ?? "",
      });
    }
  }

  const projectIds = [...byUser.values()].flatMap((client) => client.projects.map((p) => p.id));
  if (projectIds.length > 0) {
    const holders = projectIds.map(() => "?").join(",");

    // 三个口径一起取：本月笔数与支出、最近有数据的月份、已有的分享令牌
    const [monthly, latest, shares] = await Promise.all([
      c.env.DB.prepare(
        `SELECT project_id,
                COUNT(*) AS record_count,
                COALESCE(SUM(CASE WHEN direction = 'income' THEN 0 ELSE amount END), 0) AS expense_total
           FROM invoice_records
          WHERE project_id IN (${holders}) AND substr(invoice_date, 1, 7) = ?
          GROUP BY project_id`
      )
        .bind(...projectIds, month)
        .all<ProjectStatRow>(),
      c.env.DB.prepare(
        `SELECT project_id, MAX(substr(invoice_date, 1, 7)) AS latest_month
           FROM invoice_records
          WHERE project_id IN (${holders}) AND invoice_date IS NOT NULL AND invoice_date <> ''
          GROUP BY project_id`
      )
        .bind(...projectIds)
        .all<LatestMonthRow>(),
      c.env.DB.prepare(
        `SELECT project_id, share_token FROM report_snapshots
          WHERE project_id IN (${holders}) AND status = 'ready' AND share_token IS NOT NULL
          ORDER BY created_at DESC`
      )
        .bind(...projectIds)
        .all<ShareRow>(),
    ]);

    const stats = new Map<string, ProjectStatRow>();
    for (const row of monthly.results ?? []) stats.set(row.project_id, row);

    const latestByProject = new Map<string, string | null>();
    for (const row of latest.results ?? []) latestByProject.set(row.project_id, row.latest_month);

    // 结果按 created_at 降序，同一个项目取到的第一条就是最新的分享
    const shareByProject = new Map<string, string>();
    for (const row of shares.results ?? []) {
      if (!shareByProject.has(row.project_id)) shareByProject.set(row.project_id, row.share_token);
    }

    for (const client of byUser.values()) {
      for (const project of client.projects) {
        const stat = stats.get(project.id);
        project.record_count = Number(stat?.record_count ?? 0);
        project.expense_total = Math.round(Number(stat?.expense_total ?? 0) * 100) / 100;
        project.latest_month = latestByProject.get(project.id) ?? null;
        const token = shareByProject.get(project.id);
        project.has_share = !!token;
        project.share_path = token ? sharePath(token, partner.code) : null;
      }
    }
  }

  return c.json({
    partner: { code: partner.code, name: partner.name },
    month,
    clients: sortClients([...byUser.values()]).map((client) => ({
      user_id: client.user_id,
      name: client.name,
      email: client.email,
      joined_at: client.joined_at,
      projects: client.projects.map((p) => ({
        id: p.id,
        name: p.name,
        currency: p.currency,
        latest_month: p.latest_month,
        record_count: p.record_count,
        expense_total: p.expense_total,
        has_share: p.has_share,
        share_path: p.share_path,
      })),
    })),
  });
});

/**
 * 定位客户的项目与月份。
 *
 * 前端多项目客户会先选项目再请求；不传项目时退到该客户的第一个项目，
 * 让点进来就能看，不因为少一个参数给 400。
 */
async function resolveTarget(
  c: Context<{ Bindings: Env; Variables: { user: UserRow } }>,
  clientUserId: string
) {
  const rawProject = c.req.query("project");
  let project: { id: string; name: string; currency: string | null };

  if (rawProject) {
    if (!isUuid(rawProject)) throw notFound("Project not found");
    project = await assertClientProject(c.env.DB, rawProject, clientUserId);
  } else {
    const first = await c.env.DB.prepare(
      "SELECT id, name, currency FROM projects WHERE user_id = ? ORDER BY created_at ASC LIMIT 1"
    )
      .bind(clientUserId)
      .first<{ id: string; name: string; currency: string | null }>();
    if (!first) throw notFound("Project not found");
    project = first;
  }

  const rawMonth = c.req.query("month");
  let month: string;
  if (rawMonth) {
    month = resolveMonth(rawMonth);
  } else {
    const latest = await c.env.DB.prepare(
      "SELECT MAX(substr(invoice_date, 1, 7)) AS m FROM invoice_records WHERE project_id = ? AND invoice_date IS NOT NULL AND invoice_date <> ''"
    )
      .bind(project.id)
      .first<{ m: string | null }>();
    month = latest?.m ?? previousMonth();
  }

  return { project, month };
}

router.get("/accountant/clients/:userId/pack", async (c) => {
  const u = c.get("user");
  requireAccountant(u);
  const partner = await myPartner(c.env.DB, u.id);

  const clientUserId = c.req.param("userId");
  if (!isUuid(clientUserId)) throw notFound("Client not found");
  await assertClient(c.env.DB, clientUserId, partner.code);

  const { project, month } = await resolveTarget(c, clientUserId);
  const pack = buildPack(await loadRecords(c.env.DB, project.id, clientUserId), month, nowIso());

  const snapshot = await c.env.DB.prepare(
    `SELECT share_token, created_at FROM report_snapshots
      WHERE project_id = ? AND status = 'ready' AND share_token IS NOT NULL AND summary = ?
      ORDER BY created_at DESC LIMIT 1`
  )
    .bind(project.id, month)
    .first<{ share_token: string; created_at: string }>();

  return c.json({
    ...pack,
    project_name: project.name,
    currency: project.currency ?? "USD",
    share: snapshot
      ? {
          token: snapshot.share_token,
          path: sharePath(snapshot.share_token, partner.code),
          shared_at: snapshot.created_at,
        }
      : null,
  });
});

router.get("/accountant/clients/:userId/pack/csv", async (c) => {
  const u = c.get("user");
  requireAccountant(u);
  const partner = await myPartner(c.env.DB, u.id);

  const clientUserId = c.req.param("userId");
  if (!isUuid(clientUserId)) throw notFound("Client not found");
  await assertClient(c.env.DB, clientUserId, partner.code);

  const { project, month } = await resolveTarget(c, clientUserId);
  const csv = renderPackCsv(await loadRecords(c.env.DB, project.id, clientUserId), month);

  return c.body(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="pack-${month}.csv"`,
    "Cache-Control": "no-store",
  });
});

router.get("/accountant/clients/:userId/pack/qb-csv", async (c) => {
  const u = c.get("user");
  requireAccountant(u);
  const partner = await myPartner(c.env.DB, u.id);

  const clientUserId = c.req.param("userId");
  if (!isUuid(clientUserId)) throw notFound("Client not found");
  await assertClient(c.env.DB, clientUserId, partner.code);

  const { project, month } = await resolveTarget(c, clientUserId);
  const records = monthRecords(await loadRecords(c.env.DB, project.id, clientUserId), month);
  const full = c.req.query("format") === "full";

  const body = "\uFEFF" + qbCsvRows(records, { full }).join("\r\n") + "\r\n";
  return c.body(body, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="quickbooks-${month}.csv"`,
    "Cache-Control": "no-store",
  });
});

export default router;
