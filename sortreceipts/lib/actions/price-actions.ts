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
  /** 当月平均每行金额；没有数量时作为价格代理 */
  avg: number | null;
  /** 当月加权平均单价；没有数量时为 null */
  unit_price: number | null;
  count: number;
}

export interface PriceItem {
  key: string;
  item_name: string;
  merchant_name: string;
  occurrences: number;
  /** unit_price：有数量且单位一致；line_amount：退回整行金额 */
  basis: "unit_price" | "line_amount";
  unit: string | null;
  months: PriceMonthPoint[];
  latest: PriceMonthPoint | null;
  previous: PriceMonthPoint | null;
  change_amount: number | null;
  change_pct: number | null;
}

export interface PriceHistory {
  /** 项目币种，金额显示按它走 */
  currency: string;
  /** 整批商品的口径；mixed 表示部分商品有单价、部分退回整行金额 */
  basis: "unit_price" | "line_amount" | "mixed";
  months: string[];
  items: PriceItem[];
}

export interface PriceRadarPoint {
  date: string;
  price: number;
  quantity: number | null;
  unit: string | null;
}

export interface PriceRadarItem {
  key: string;
  item_name: string;
  merchant_name: string;
  basis: "unit_price" | "line_amount";
  unit: string | null;
  latest: PriceRadarPoint;
  previous: PriceRadarPoint;
  change_amount: number;
  change_pct: number;
  occurrences: number;
}

export interface PriceRadar {
  currency: string;
  basis: "unit_price" | "line_amount" | "mixed";
  since: string;
  days: number;
  items: PriceRadarItem[];
  scanned: number;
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

/** 价格雷达：最近一次进价对比上一次，默认看最近 30 天有进货的商品 */
export async function getPriceRadar(
  projectId: string,
  days = 30,
  limit = 20
): Promise<PriceRadar> {
  await requireUser();
  return apiFetch<PriceRadar>(
    `/api/projects/${projectId}/price-radar?days=${days}&limit=${limit}`
  );
}
