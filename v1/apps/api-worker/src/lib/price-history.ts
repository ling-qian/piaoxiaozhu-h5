/**
 * 供应商价格历史：把账单明细行归并成「供应商 × 商品」的月度曲线。
 *
 * ## 口径
 *
 * 优先用单价：账单行带数量与单位时，`unit_price = 当月金额合计 ÷ 数量合计`。
 * 只有该商品的所有行都带同一个单位时才这么算；单位缺失或混用（箱 / 枚 / lb）
 * 时退回整行金额的平均值 `avg`，并用 `basis` 明示，避免把换包装误读成涨价。
 *
 * ## 为什么不做模糊匹配
 *
 * 商品名里的规格（500ml、1kg、30枚）本身就是价格变化的原因。
 * 用编辑距离把「鸡蛋 30枚」并到「鸡蛋 12枚」，曲线会好看，但结论不可复核。
 * 宁可同一商品拆成两条线，只展示出现 ≥2 次的，让人工去合并。
 */

import { normalizeUnit, unitPriceFromAmount } from "./units";

export interface PriceRow {
  merchant_name: string | null;
  item_name: string | null;
  amount: number | null;
  quantity?: number | null;
  unit?: string | null;
  unit_price?: number | null;
  invoice_date: string | null;
}

export interface PriceMonthPoint {
  month: string;
  /** 当月该商品所有明细行的金额合计；无数据时为 null */
  total: number | null;
  /** 当月平均每行金额；没有数量时作为价格代理 */
  avg: number | null;
  /** 当月加权平均单价（金额合计 ÷ 数量合计）；没有数量时为 null */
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
  /** 只有在 basis=unit_price 时才有值 */
  unit: string | null;
  months: PriceMonthPoint[];
  latest: PriceMonthPoint | null;
  previous: PriceMonthPoint | null;
  change_amount: number | null;
  change_pct: number | null;
}

export interface PriceHistory {
  months: string[];
  items: PriceItem[];
}

/** 金额保留两位，避免浮点尾巴进到 JSON 里 */
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * 商品名归一化。
 *
 * NFKC 顺手处理全角字母/数字/货币符号（Ｃｏｃａ → coca、￥ → ¥）。
 * 只剥「明显是金额或数量」的行尾噪声：
 *   - 货币前缀金额：￥58.00、$5
 *   - 乘号数量：×24、x2、*3
 *   - 带小数的裸金额：12.00
 * 不剥行尾的整数（可能是规格/件数），宁可留着，也不要误伤。
 */
export function normalizeItemName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = String(raw)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  // 行尾货币金额：￥58.00 / $5 / ¥ 12.5
  s = s.replace(/\s*[¥$€£]\s*\d+(?:\.\d+)?\s*$/u, "");
  // 行尾乘号数量：×24 / x2 / *3
  s = s.replace(/\s*[x×*]\s*\d+\s*$/u, "");
  // 行尾带小数的裸金额：12.00
  s = s.replace(/\s+\d+\.\d+\s*$/u, "");

  s = s.replace(/^[\s*·\-/]+|[\s*·\-/]+$/g, "").replace(/\s+/g, " ").trim();

  if (!s || /^\d+(?:\.\d+)?$/.test(s)) return null;
  return s;
}

/** 供应商名的归一化只做大小写与空白，保留原始措辞用于显示 */
export function normalizeMerchantName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  return s || null;
}

/** 从 now 往回数 N 个月（含当月），返回 YYYY-MM 升序 */
export function monthKeys(count: number, now: Date = new Date()): string[] {
  const keys: string[] = [];
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

interface MonthBucket {
  total: number;
  count: number;
  /** 按单位分开累计，避免箱和枚混进同一个加权平均 */
  byUnit: Map<string, { amount: number; quantity: number }>;
}

interface Group {
  itemName: string;
  merchantName: string;
  byMonth: Map<string, MonthBucket>;
  occurrences: number;
  units: Set<string>;
}

/**
 * 汇总价格曲线。
 *
 * 只保留出现 ≥2 次的商品：只出现一次的行没有可比对象，
 * 展示出来只会让列表显得很长却学不到东西。
 */
export function buildPriceHistory(rows: PriceRow[], months: string[]): PriceHistory {
  const allowed = new Set(months);
  const groups = new Map<string, Group>();

  for (const row of rows) {
    const itemKey = normalizeItemName(row.item_name);
    const merchantKey = normalizeMerchantName(row.merchant_name);
    if (!itemKey || !merchantKey) continue;

    const date = String(row.invoice_date ?? "").slice(0, 7);
    if (!allowed.has(date)) continue;

    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const key = `${merchantKey}\u0000${itemKey}`;
    const group = groups.get(key) ?? {
      itemName: String(row.item_name).normalize("NFKC").replace(/\s+/g, " ").trim(),
      merchantName: String(row.merchant_name).normalize("NFKC").replace(/\s+/g, " ").trim(),
      byMonth: new Map(),
      occurrences: 0,
      units: new Set<string>(),
    };
    const bucket = group.byMonth.get(date) ?? { total: 0, count: 0, byUnit: new Map() };
    bucket.total += amount;
    bucket.count += 1;

    const quantity = Number(row.quantity);
    const unit = normalizeUnit(row.unit);
    if (Number.isFinite(quantity) && quantity > 0 && unit) {
      group.units.add(unit);
      const unitBucket = bucket.byUnit.get(unit) ?? { amount: 0, quantity: 0 };
      unitBucket.amount += amount;
      unitBucket.quantity += quantity;
      bucket.byUnit.set(unit, unitBucket);
    }

    group.byMonth.set(date, bucket);
    group.occurrences += 1;
    groups.set(key, group);
  }

  const items: PriceItem[] = [];
  for (const [key, group] of groups) {
    if (group.occurrences < 2) continue;

    // 只有一个单位才敢算单价；混用单位时退回整行金额，避免把换包装误报成涨价
    const basis = group.units.size === 1 ? ("unit_price" as const) : ("line_amount" as const);
    const unit = basis === "unit_price" ? [...group.units][0]! : null;

    const points: PriceMonthPoint[] = months.map((month) => {
      const bucket = group.byMonth.get(month);
      if (!bucket) return { month, total: null, avg: null, unit_price: null, count: 0 };

      const unitBucket = unit ? bucket.byUnit.get(unit) : undefined;
      const unitPrice = unitBucket
        ? unitPriceFromAmount(unitBucket.amount, unitBucket.quantity)
        : null;

      return {
        month,
        total: round2(bucket.total),
        avg: round2(bucket.total / bucket.count),
        unit_price: unitPrice === null ? null : round2(unitPrice),
        count: bucket.count,
      };
    });

    const priceOf = (p: PriceMonthPoint) => (basis === "unit_price" ? p.unit_price : p.avg);
    const filled = points.filter((p) => priceOf(p) !== null);
    const latest = filled.length > 0 ? filled[filled.length - 1]! : null;
    const previous = filled.length > 1 ? filled[filled.length - 2]! : null;

    let changeAmount: number | null = null;
    let changePct: number | null = null;
    const latestPrice = latest ? priceOf(latest) : null;
    const previousPrice = previous ? priceOf(previous) : null;
    if (latestPrice != null && previousPrice != null) {
      changeAmount = round2(latestPrice - previousPrice);
      if (previousPrice !== 0) {
        changePct = round2(((latestPrice - previousPrice) / previousPrice) * 100);
      }
    }

    items.push({
      key,
      item_name: group.itemName,
      merchant_name: group.merchantName,
      occurrences: group.occurrences,
      basis,
      unit,
      months: points,
      latest,
      previous,
      change_amount: changeAmount,
      change_pct: changePct,
    });
  }

  // 涨得最多的排前面；没有环比的（只有一个月）排最后
  items.sort((a, b) => {
    if (a.change_pct === null && b.change_pct === null) return b.occurrences - a.occurrences;
    if (a.change_pct === null) return 1;
    if (b.change_pct === null) return -1;
    return b.change_pct - a.change_pct;
  });

  return { months, items };
}
