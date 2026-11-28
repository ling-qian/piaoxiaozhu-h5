/**
 * 价格雷达：最近一次进价对比上一次进价。
 *
 * 与 `/price-history` 的分工：
 *   - price-history 按月看长期趋势；
 *   - price-radar 按采购次数看「这次比上次贵/便宜多少」，给周报和项目页用。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import { daysAgo, buildPriceRadar, radarBasis, type RadarRow } from "../lib/price-radar";
import { normalizeMerchantName } from "../lib/price-history";
import { assertProject } from "./pack";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

const DEFAULT_DAYS = 30;
const MAX_DAYS = 180;
const MIN_DAYS = 7;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/** 找上一次进价，窗口要盖住跨年的采购；最近一次仍只看 `days` 天内 */
const HISTORY_DAYS = 400;

router.get("/projects/:projectId/price-radar", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const rawDays = c.req.query("days");
  const days = rawDays === undefined ? DEFAULT_DAYS : Number(rawDays);
  if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
    throw badRequest(`days 应为 ${MIN_DAYS}–${MAX_DAYS} 的整数`);
  }

  const rawLimit = c.req.query("limit");
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw badRequest(`limit 应为 1–${MAX_LIMIT} 的整数`);
  }

  const merchant = (c.req.query("merchant") ?? "").trim();
  const merchantKey = merchant ? normalizeMerchantName(merchant) : null;

  const project = await assertProject(c.env.DB, projectId, u.id);
  const since = daysAgo(HISTORY_DAYS);

  const rows = await c.env.DB.prepare(
    `SELECT merchant_name, item_name, amount, quantity, unit, unit_price, invoice_date
       FROM invoice_records
      WHERE project_id = ? AND user_id = ? AND direction = 'out'
        AND item_name IS NOT NULL AND item_name <> ''
        AND invoice_date >= ?
      ORDER BY invoice_date`
  )
    .bind(projectId, u.id, since)
    .all<RadarRow>();

  const filtered = merchantKey
    ? (rows.results ?? []).filter(
        (r) => normalizeMerchantName(r.merchant_name) === merchantKey
      )
    : rows.results ?? [];

  const radar = buildPriceRadar(filtered, { days, limit });

  return c.json({
    currency: project.currency ?? "USD",
    basis: radarBasis(radar.items),
    ...radar,
  });
});

export default router;
