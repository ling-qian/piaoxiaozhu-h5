/**
 * 月度会计交付包：汇总、异常清单、明细 CSV、只读分享链接。
 *
 * 分享走 `report_snapshots` 而不是另建一套表：这张表本来就是存
 * 「报表某一版结果 + 分享令牌」的，字段够用，而且令牌唯一索引已经在。
 *
 * 分享链接是快照而不是实时视图。会计看到的数字必须和用户发出去那一刻一致，
 * 否则用户说「这个月支出 8 万」，会计打开却看到 9 万，两个人对不上账。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { PackRecord } from "../lib/pack";
import { buildPack, currentMonth, isMonthKey, previousMonth, renderPackCsv } from "../lib/pack";
import { buildOutstanding } from "../lib/outstanding";
import { cosPresignGet } from "../lib/cos";
import type { UserRow } from "../db/types";
import { badRequest, forbidden, isUuid, notFound } from "../lib/http";
import { effectivePlanCode, getPlan } from "../lib/plans";
import { nowIso } from "../lib/time";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

/** 交付包要的列，不用 SELECT *：正文与文件路径这些字段不参与计算 */
const RECORD_COLUMNS = `id, direction, amount, tax_amount, invoice_date, merchant_name,
  category_l1, category_l2, invoice_no, invoice_code, file_id, reason, item_name, invoice_status,
  duplicate_released_at`;

export async function assertProject(db: D1Database, projectId: string, userId: string) {
  const row = await db
    .prepare("SELECT id, name, currency FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, userId)
    .first<{ id: string; name: string; currency: string | null }>();
  if (!row) throw notFound("Project not found");
  return row;
}

/**
 * 导出与分享属于付费权益（PLANS[].canExport）。
 *
 * 查看交付包本身不拦：免费用户也要能看到汇总，才知道自己买的是什么。
 * 套餐按到期时间惰性判定，和 `/api/me/quota` 用的是同一套逻辑。
 */
function assertCanExport(u: UserRow): void {
  const plan = getPlan(effectivePlanCode(u.plan_code, u.plan_expires_at));
  if (!plan.canExport) {
    throw forbidden("当前套餐不含导出，升级后可以下载 CSV 和生成分享链接");
  }
}

/** 月份参数校验。会计端复用同一套，避免两个入口对非法月份给出不同状态码 */
export function resolveMonth(raw: string | undefined | null): string {
  if (!raw) return previousMonth();
  if (!isMonthKey(raw)) throw badRequest("month 格式应为 YYYY-MM");
  return raw;
}

/**
 * 项目的全部记录。按 user_id 过滤是给「我的项目」用的；
 * 会计端已经先校验了项目归属，传客户的 user_id 即可复用同一条取数逻辑。
 */
export async function loadRecords(
  db: D1Database,
  projectId: string,
  userId: string
): Promise<PackRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${RECORD_COLUMNS} FROM invoice_records WHERE project_id = ? AND user_id = ?`)
    .bind(projectId, userId)
    .all<PackRecord>();
  return results ?? [];
}

/** 已有快照时直接复用令牌，用户复制过的链接不会因为再点一次分享就失效 */
async function findSnapshot(db: D1Database, projectId: string, userId: string, month: string) {
  return db
    .prepare(
      `SELECT id, share_token, created_at FROM report_snapshots
       WHERE project_id = ? AND user_id = ? AND summary = ? AND status = 'ready'
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(projectId, userId, month)
    .first<{ id: string; share_token: string | null; created_at: string }>();
}

/**
 * 分享链接带上推荐来源。
 *
 * 用户注册时若带着会计的码，之后他发出去的每一份交付包都继续带这个码。
 * 这样会计把一份样例转发给第二家店时，新注册仍然算在他头上。
 */
async function referralOf(db: D1Database, userId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT partner_code FROM referrals WHERE user_id = ?")
    .bind(userId)
    .first<{ partner_code: string }>();
  return row?.partner_code ?? null;
}

function sharePath(token: string, ref: string | null): string {
  return ref ? `/share/${token}?ref=${encodeURIComponent(ref)}` : `/share/${token}`;
}

router.get("/projects/:projectId/pack", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  const project = await assertProject(c.env.DB, projectId, u.id);

  const month = resolveMonth(c.req.query("month"));
  const records = await loadRecords(c.env.DB, projectId, u.id);
  const pack = buildPack(records, month, nowIso());

  const snapshot = await findSnapshot(c.env.DB, projectId, u.id, month);
  const ref = snapshot?.share_token ? await referralOf(c.env.DB, u.id) : null;
  return c.json({
    ...pack,
    // 交付包抬头要写商户名，会计才知道这是哪家店的账
    project_name: project.name,
    // 币种跟着项目走，前端据此显示金额符号
    currency: project.currency ?? "USD",
    share: snapshot?.share_token
      ? {
          token: snapshot.share_token,
          path: sharePath(snapshot.share_token, ref),
          shared_at: snapshot.created_at,
        }
      : null,
  });
});

/**
 * 项目页的「本月发现」：只回异常，不回汇总。
 *
 * 用户每次打开项目就该看见哪里可能出了问题，而不是等到月底生成交付包才发现。
 * 月份固定为当前月；没有日期的记录不属于任何月份，照常报出来。
 */
router.get("/projects/:projectId/findings", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  const project = await assertProject(c.env.DB, projectId, u.id);

  const month = currentMonth();
  const pack = buildPack(await loadRecords(c.env.DB, projectId, u.id), month, nowIso());

  return c.json({
    month,
    // 金额符号跟着项目币种走，前端不写死
    currency: project.currency ?? "USD",
    record_count: pack.summary.record_count,
    exceptions: pack.exceptions,
  });
});

/**
 * 项目页的「待补票据」：缺票支出按月份/供应商聚合 + 没能识别的邮件附件。
 *
 * 缺票只看「支出且没有发票号、没有文件」，与交付包同口径。
 * 待确认文件只列邮件来源：站内上传失败由上传页当场提示，混进来会让清单变吵。
 */
router.get("/projects/:projectId/outstanding", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  const project = await assertProject(c.env.DB, projectId, u.id);

  const outstanding = buildOutstanding(
    await loadRecords(c.env.DB, projectId, u.id),
    project.currency ?? "USD"
  );

  const { results } = await c.env.DB.prepare(
    `SELECT id, content_kind, created_at, file_key FROM invoice_files
     WHERE project_id = ? AND user_id = ? AND source = 'email' AND ocr_status = 'failed'
     ORDER BY created_at DESC LIMIT 20`
  )
    .bind(projectId, u.id)
    .all<{ id: string; content_kind: string; created_at: string; file_key: string }>();

  const { COS_BUCKET_NAME, COS_REGION, COS_SECRET_ID, COS_SECRET_KEY } = c.env;
  const pendingFiles = await Promise.all(
    (results ?? []).map(async (f) => {
      let viewUrl: string | null = null;
      if (COS_BUCKET_NAME && COS_REGION && COS_SECRET_ID && COS_SECRET_KEY) {
        try {
          viewUrl = await cosPresignGet({
            bucket: COS_BUCKET_NAME,
            region: COS_REGION,
            secretId: COS_SECRET_ID,
            secretKey: COS_SECRET_KEY,
            key: f.file_key,
            expires: 3600,
          });
        } catch (e) {
          // 签不出展示地址不影响清单本身，前端会退化成纯文字
          console.warn("[outstanding] 生成文件展示地址失败:", f.id, e);
        }
      }
      return {
        id: f.id,
        content_kind: f.content_kind,
        created_at: f.created_at,
        view_url: viewUrl,
      };
    })
  );

  return c.json({ ...outstanding, pending_files: pendingFiles });
});

router.get("/projects/:projectId/pack/csv", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  await assertProject(c.env.DB, projectId, u.id);
  assertCanExport(u);

  const month = resolveMonth(c.req.query("month"));
  const csv = renderPackCsv(await loadRecords(c.env.DB, projectId, u.id), month);

  return c.body(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="pack-${month}.csv"`,
    "Cache-Control": "no-store",
  });
});

router.post("/projects/:projectId/pack/share", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");
  const project = await assertProject(c.env.DB, projectId, u.id);
  assertCanExport(u);

  const body = await c.req.json<any>().catch(() => ({}));
  const month = resolveMonth(body?.month);

  const pack = buildPack(await loadRecords(c.env.DB, projectId, u.id), month, nowIso());
  // 快照里要带币种：分享页没有项目上下文，只能从快照本身读
  const detail = JSON.stringify({ ...pack, currency: project.currency ?? "USD" });
  const ts = nowIso();

  const ref = await referralOf(c.env.DB, u.id);
  const existing = await findSnapshot(c.env.DB, projectId, u.id, month);
  if (existing?.share_token) {
    await c.env.DB.prepare(
      "UPDATE report_snapshots SET detail_json = ?, created_at = ? WHERE id = ?"
    )
      .bind(detail, ts, existing.id)
      .run();
    return c.json({
      token: existing.share_token,
      path: sharePath(existing.share_token, ref),
      shared_at: ts,
    });
  }

  // 令牌是访问凭据，32 位十六进制足够。不用自增或短码：短码能被枚举，
  // 枚举到就是别人的账目。
  const token = crypto.randomUUID().replace(/-/g, "");
  const id = crypto.randomUUID();
  const versionRow = await c.env.DB.prepare(
    "SELECT MAX(version) AS v FROM report_snapshots WHERE project_id = ?"
  )
    .bind(projectId)
    .first<{ v: number | null }>();
  const version = Number(versionRow?.v ?? 0) + 1;

  await c.env.DB.prepare(
    `INSERT INTO report_snapshots (id, project_id, user_id, version, summary, detail_json, share_token, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?)`
  )
    .bind(id, projectId, u.id, version, month, detail, token, ts)
    .run();

  return c.json({ token, path: sharePath(token, ref), shared_at: ts }, 201);
});

/**
 * 只读分享：不需要登录，凭令牌取快照。
 *
 * 这条路由在入口的鉴权白名单里。返回的是生成时刻的数据，不含用户信息，
 * 也不含水印以外的任何登录态。
 */
router.get("/share/:token", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) throw notFound("Share link not found");

  const row = await c.env.DB.prepare(
    `SELECT rs.detail_json, rs.created_at, p.name AS project_name
     FROM report_snapshots rs JOIN projects p ON p.id = rs.project_id
     WHERE rs.share_token = ? AND rs.status = 'ready'`
  )
    .bind(token)
    .first<{ detail_json: string | null; created_at: string; project_name: string }>();

  if (!row?.detail_json) throw notFound("Share link not found");

  let pack: unknown;
  try {
    pack = JSON.parse(row.detail_json);
  } catch {
    // 快照被外部写坏了，当作不存在，而不是把半截 JSON 吐给访客
    throw notFound("Share link not found");
  }

  return c.json({ project_name: row.project_name, shared_at: row.created_at, pack });
});

export default router;
