/**
 * 价格雷达：同一商品「最近一次进价」对比「上一次进价」。
 *
 * 与 `price-history` 的区别：
 *   - price-history 按月看趋势，回答「这半年贵了没有」；
 *   - price-radar 按采购次数看变化，回答「这次进货比上次贵了多少」。
 *
 * 口径优先用单价（金额 ÷ 数量）。只有商品的所有行都带同一个单位时才这么算；
 * 单位缺失或混用（箱 / 枚 / lb）时退回整行金额，并在 `basis` 里明示，
 * 避免把「换了大包装」误报成「涨价」。
 */

import { normalizeItemName, normalizeMerchantName } from "./price-history";
import { normalizeUnit, unitPriceFromAmount } from "./units";

export interface RadarRow {
  merchant_name: string | null;
  item_name: string | null;
  amount: number | null;
  quantity?: number | null;
  unit?: string | null;
  unit_price?: number | null;
  invoice_date: string | null;
}

export interface RadarPoint {
  date: string;
  price: number;
  quantity: number | null;
  unit: string | null;
}

export interface RadarItem {
  key: string;
  item_name: string;
  merchant_name: string;
  basis: "unit_price" | "line_amount";
  unit: string | null;
  latest: RadarPoint;
  previous: RadarPoint;
  change_amount: number;
  change_pct: number;
  /** 这个商品在窗口内出现的明细行数 */
  occurrences: number;
}

export interface PriceRadar {
  since: string;
  days: number;
  items: RadarItem[];
  /** 窗口内有两次可比进价的商品数，用于告诉用户「扫了多少个」 */
  scanned: number;
}

export interface RadarOptions {
  days: number;
  limit: number;
  now?: Date;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** UTC 日期字符串，避免服务器时区把「今天」算偏一天 */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function daysAgo(days: number, now: Date = new Date()): string {
  return isoDate(new Date(now.getTime() - days * 86_400_000));
}

interface RowPoint {
  date: string;
  amount: number;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
}

interface Group {
  itemName: string;
  merchantName: string;
  rows: RowPoint[];
  units: Set<string>;
}

interface DateBucket {
  date: string;
  amount: number;
  quantity: number;
  count: number;
}

function positive(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 把同一天的多次进货合成一个点，避免同一天的多行互相「涨价」 */
function aggregate(rows: RowPoint[], byUnit: boolean, unit: string | null): RadarPoint[] {
  const buckets = new Map<string, DateBucket>();

  for (const row of rows) {
    if (byUnit && (row.quantity === null || row.unit !== unit || row.unitPrice === null)) continue;
    const bucket = buckets.get(row.date) ?? { date: row.date, amount: 0, quantity: 0, count: 0 };
    bucket.amount += row.amount;
    bucket.count += 1;
    if (byUnit) bucket.quantity += row.quantity ?? 0;
    buckets.set(row.date, bucket);
  }

  return [...buckets.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((b) => {
      const price = byUnit
        ? unitPriceFromAmount(b.amount, b.quantity)
        : round2(b.amount / b.count);
      return {
        date: b.date,
        price: price === null ? 0 : (byUnit ? round4(price) : price),
        quantity: byUnit ? round4(b.quantity) : null,
        unit: byUnit ? unit : null,
      };
    })
    .filter((p) => p.price > 0);
}

export function buildPriceRadar(rows: RadarRow[], opts: RadarOptions): PriceRadar {
  const now = opts.now ?? new Date();
  const cutoff = daysAgo(opts.days, now);
  const groups = new Map<string, Group>();

  for (const row of rows) {
    const itemKey = normalizeItemName(row.item_name);
    const merchantKey = normalizeMerchantName(row.merchant_name);
    if (!itemKey || !merchantKey) continue;

    const date = String(row.invoice_date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    const amount = positive(row.amount);
    if (amount === null) continue;

    const quantity = positive(row.quantity);
    const unit = normalizeUnit(row.unit);
    const unitPrice =
      quantity !== null
        ? unitPriceFromAmount(amount, quantity)
        : positive(row.unit_price);

    const key = `${merchantKey}\u0000${itemKey}`;
    const group = groups.get(key) ?? {
      itemName: String(row.item_name).normalize("NFKC").replace(/\s+/g, " ").trim(),
      merchantName: String(row.merchant_name).normalize("NFKC").replace(/\s+/g, " ").trim(),
      rows: [],
      units: new Set<string>(),
    };

    if (quantity !== null && unit !== null) group.units.add(unit);
    group.rows.push({ date, amount, quantity, unit, unitPrice });
    groups.set(key, group);
  }

  const items: RadarItem[] = [];
  let scanned = 0;

  for (const [key, group] of groups) {
    // 只有一个单位才敢按单价比较；混用单位时退回整行金额
    const byUnit = group.units.size === 1;
    const unit = byUnit ? [...group.units][0]! : null;
    const points = aggregate(group.rows, byUnit, unit);
    if (points.length < 2) continue;

    const latest = points[points.length - 1]!;
    const previous = points[points.length - 2]!;

    // 只报「最近还在进货」的商品：上个月就停售的商品不该占版面
    if (latest.date < cutoff) continue;
    if (previous.price <= 0) continue;

    scanned += 1;
    items.push({
      key,
      item_name: group.itemName,
      merchant_name: group.merchantName,
      basis: byUnit ? "unit_price" : "line_amount",
      unit,
      latest,
      previous,
      change_amount: round2(latest.price - previous.price),
      change_pct: round2(((latest.price - previous.price) / previous.price) * 100),
      occurrences: group.rows.length,
    });
  }

  items.sort((a, b) => b.change_pct - a.change_pct || b.change_amount - a.change_amount);

  return {
    since: cutoff,
    days: opts.days,
    items: items.slice(0, opts.limit),
    scanned,
  };
}

export type RadarBasis = "unit_price" | "line_amount" | "mixed";

/** 给接口响应用：整批商品是统一单价口径，还是混着来 */
export function radarBasis(items: RadarItem[]): RadarBasis {
  if (items.length === 0) return "line_amount";
  const unit = items.filter((i) => i.basis === "unit_price").length;
  if (unit === items.length) return "unit_price";
  if (unit === 0) return "line_amount";
  return "mixed";
}
