"use server";

/**
 * 供应商价格历史的数据操作。
 *
 * 聚合全部在后端做（金额口径、归一化规则只有一处实现），
 * 前端只负责取数与展示。
 */

import { apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";

export interface PriceMonthPoint {
  month: string;
  /** 当月该商品的整行金额合计；没有数据时为 null */
  total: number | null;
  /** 均价代理：total / count。账单没有数量列，不是真正的单价 */
  avg: number | null;
  count: number;
}

export interface PriceItem {
  key: string;
  item_name: string;
  merchant_name: string;
  occurrences: number;
  months: PriceMonthPoint[];
  latest: PriceMonthPoint | null;
  previous: PriceMonthPoint | null;
  change_amount: number | null;
  change_pct: number | null;
}

export interface PriceHistory {
  /** 项目币种，金额显示按它走 */
  currency: string;
  /** 计价口径，固定为 line_amount：按整行金额，未除以数量 */
  basis: "line_amount";
  months: string[];
  items: PriceItem[];
}

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");
}

export async function getPriceHistory(
  projectId: string,
  months = 6,
  merchant?: string
): Promise<PriceHistory> {
  await requireUser();
  const query = [`months=${months}`];
  if (merchant?.trim()) query.push(`merchant=${encodeURIComponent(merchant.trim())}`);
  return apiFetch<PriceHistory>(`/api/projects/${projectId}/price-history?${query.join("&")}`);
}
