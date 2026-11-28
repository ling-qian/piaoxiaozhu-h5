/**
 * 供应商价格历史。
 *
 * 回答一个很具体的问题：「这家供应商的鸡蛋，这个月比上个月贵了吗」。
 * 数据来自账单批量入账时落下的 `item_name`（见 migrations/2026-11-14-item-name.sql）。
 *
 * 口径是「整行金额」，不是真正的单价——账单明细没有数量列。
 * 响应里用 `basis: "line_amount"` 明示，前端必须把这句话显示出来，
 * 否则采购量变化会被误读成涨价。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import { buildPriceHistory, monthKeys, normalizeMerchantName, type PriceRow } from "../lib/price-history";
import { assertProject } from "./pack";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

const DEFAULT_MONTHS = 6;
const MAX_MONTHS = 24;

router.get("/projects/:projectId/price-history", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const rawMonths = c.req.query("months");
  const monthsCount = rawMonths === undefined ? DEFAULT_MONTHS : Number(rawMonths);
  if (!Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > MAX_MONTHS) {
    throw badRequest(`months 应为 1–${MAX_MONTHS} 的整数`);
  }

  const merchant = (c.req.query("merchant") ?? "").trim();
  const merchantKey = merchant ? normalizeMerchantName(merchant) : null;

  const project = await assertProject(c.env.DB, projectId, u.id);
  const months = monthKeys(monthsCount);
  const since = `${months[0]}-01`;

  const rows = await c.env.DB.prepare(
    `SELECT merchant_name, item_name, amount, quantity, unit, unit_price, invoice_date
       FROM invoice_records
      WHERE project_id = ? AND user_id = ? AND direction = 'out'
        AND item_name IS NOT NULL AND item_name <> ''
        AND invoice_date >= ?
      ORDER BY invoice_date`
  )
    .bind(projectId, u.id, since)
    .all<PriceRow>();

  // 供应商筛选在应用层做：库里存的是原始措辞，归一化规则只有一处实现
  const filtered = merchantKey
    ? (rows.results ?? []).filter(
        (r) => normalizeMerchantName(r.merchant_name) === merchantKey
      )
    : rows.results ?? [];

  const history = buildPriceHistory(filtered, months);

  // 整批商品是统一单价口径，还是混着来；前端据此决定口径说明
  const unitItems = history.items.filter((i) => i.basis === "unit_price").length;
  const basis =
    history.items.length === 0 || unitItems === 0
      ? "line_amount"
      : unitItems === history.items.length
        ? "unit_price"
        : "mixed";

  return c.json({
    currency: project.currency ?? "USD",
    basis,
    ...history,
  });
});

export default router;
