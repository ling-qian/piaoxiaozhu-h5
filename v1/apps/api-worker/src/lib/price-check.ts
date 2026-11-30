/**
 * 免费比价：两张同一供应商的账单，按商品名配对后给出涨跌。
 *
 * 与 `price-radar` 的分工：
 *   - price-radar 读数据库里的历史记录，回答「这次进货比上次贵多少」；
 *   - 这里只比用户当场上传的两张账单，不落库、不要求账号，
 *     用来做免费钩子：让人先看到自己真的被涨了价，再决定要不要长期跟踪。
 *
 * 口径与 `price-history` / `price-radar` 保持一致：
 *   两边都能算出同一单位的单价时比单价；否则退回整行金额，并在 `basis` 里明示。
 *   单位不同不跳过——换包装确实可能造成金额变化，但 `unit_changed` 会标出来，
 *   前端提示「这可能是包装变化，不是单纯涨价」，而不是让用户自己猜。
 */

import { normalizeItemName } from "./price-history";
import { normalizeUnit, unitPriceFromAmount } from "./units";

export interface PriceCheckLine {
  description: string | null;
  amount: number | null;
  quantity?: number | null;
  unit?: string | null;
}

export interface PriceCheckBill {
  lines: PriceCheckLine[];
}

export interface PriceCheckItem {
  item_name: string;
  /** unit_price：两边数量完整且单位一致；line_amount：退回整行金额 */
  basis: "unit_price" | "line_amount";
  /** 仅在 basis=unit_price 时有值 */
  unit: string | null;
  previous_unit: string | null;
  current_unit: string | null;
  /** 两边都识别出单位、但单位不同（如 case → box） */
  unit_changed: boolean;
  previous_quantity: number | null;
  current_quantity: number | null;
  previous_amount: number;
  current_amount: number;
  /** 参与比较的价格：单价口径是每单位价格，整行口径是行金额 */
  previous_price: number;
  current_price: number;
  change_amount: number;
  change_pct: number | null;
}

export interface PriceCheckSummary {
  previous_items: number;
  current_items: number;
  matched: number;
  increased: number;
  decreased: number;
  unchanged: number;
  only_previous: number;
  only_current: number;
}

export interface PriceCheckComparison {
  summary: PriceCheckSummary;
  /** 涨价项的平均涨幅（正数） */
  average_increase_pct: number | null;
  /** 降价项的平均跌幅（负数） */
  average_decrease_pct: number | null;
  increases: PriceCheckItem[];
  decreases: PriceCheckItem[];
}

export interface PriceCheckOptions {
  /** 每侧最多返回多少条，默认 50；只截断列表，summary 仍按全量统计 */
  limit?: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

interface Bucket {
  name: string;
  amount: number;
  /** 只有 quantityComplete 且 units 只有一个时才可用 */
  quantity: number;
  quantityComplete: boolean;
  units: Set<string>;
}

/** 展示名保留原始措辞，只压平空白；匹配键另由 normalizeItemName 生成 */
function displayName(raw: string): string {
  return raw.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/**
 * 把同一商品的多行合成一个比较单元。
 *
 * 一张账单里同一商品出现多次很常见（不同日期/不同批次），
 * 先合计再比，避免同一边的多行互相「涨价」。
 */
function bucketize(lines: PriceCheckLine[]): Map<string, Bucket> {
  const buckets = new Map<string, Bucket>();

  for (const line of lines) {
    const key = normalizeItemName(line.description);
    const amount = Number(line.amount);
    if (!key || !Number.isFinite(amount) || amount <= 0) continue;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        name: displayName(line.description ?? key),
        amount: 0,
        quantity: 0,
        quantityComplete: true,
        units: new Set(),
      };
      buckets.set(key, bucket);
    }

    bucket.amount += amount;

    const quantity = Number(line.quantity);
    const unit = normalizeUnit(line.unit);
    if (!(Number.isFinite(quantity) && quantity > 0 && unit)) {
      // 有一行缺数量/单位，合计数量就不能代表整组，单价口径不可用
      bucket.quantityComplete = false;
      continue;
    }

    bucket.quantity += quantity;
    bucket.units.add(unit);
  }

  return buckets;
}

/** 整组只有一个单位时才拿得到确定的单位；混用单位返回 null */
function singleUnit(bucket: Bucket): string | null {
  if (bucket.units.size !== 1) return null;
  return bucket.units.values().next().value ?? null;
}

/** 数量完整且单位唯一，才允许用金额 ÷ 数量算单价 */
function comparableQuantity(bucket: Bucket): number | null {
  if (!bucket.quantityComplete || bucket.units.size !== 1) return null;
  return bucket.quantity > 0 ? bucket.quantity : null;
}

function averagePct(items: PriceCheckItem[]): number | null {
  const values = items
    .map((item) => item.change_pct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length === 0) return null;
  return round2(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/** 变化小于这个幅度就当作没变：OCR 的尾数抖动不该变成一条「涨价」 */
const MIN_UNIT_CHANGE = 0.0005;
const MIN_AMOUNT_CHANGE = 0.005;
const MIN_PCT_CHANGE = 0.1;

export function comparePriceCheck(
  previous: PriceCheckBill,
  current: PriceCheckBill,
  opts: PriceCheckOptions = {}
): PriceCheckComparison {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 100);
  const before = bucketize(previous.lines);
  const after = bucketize(current.lines);

  const increases: PriceCheckItem[] = [];
  const decreases: PriceCheckItem[] = [];
  let matched = 0;
  let unchanged = 0;

  for (const [key, oldBucket] of before) {
    const newBucket = after.get(key);
    if (!newBucket) continue;
    matched += 1;

    const oldUnit = singleUnit(oldBucket);
    const newUnit = singleUnit(newBucket);
    const oldQuantity = comparableQuantity(oldBucket);
    const newQuantity = comparableQuantity(newBucket);
    const oldUnitPrice = oldQuantity === null ? null : unitPriceFromAmount(oldBucket.amount, oldQuantity);
    const newUnitPrice = newQuantity === null ? null : unitPriceFromAmount(newBucket.amount, newQuantity);

    let basis: PriceCheckItem["basis"];
    let unit: string | null = null;
    let oldPrice: number;
    let newPrice: number;

    if (
      oldUnit !== null &&
      newUnit !== null &&
      oldUnit === newUnit &&
      oldUnitPrice !== null &&
      newUnitPrice !== null
    ) {
      basis = "unit_price";
      unit = oldUnit;
      oldPrice = oldUnitPrice;
      newPrice = newUnitPrice;
    } else {
      basis = "line_amount";
      oldPrice = round2(oldBucket.amount);
      newPrice = round2(newBucket.amount);
    }

    const changeAmount = basis === "unit_price" ? round4(newPrice - oldPrice) : round2(newPrice - oldPrice);
    const pctRaw = oldPrice > 0 ? ((newPrice - oldPrice) / oldPrice) * 100 : null;
    const changePct = pctRaw === null ? null : round2(pctRaw);

    const minChange = basis === "unit_price" ? MIN_UNIT_CHANGE : MIN_AMOUNT_CHANGE;
    const flat =
      Math.abs(changeAmount) < minChange ||
      (changePct !== null && Math.abs(changePct) < MIN_PCT_CHANGE);
    if (flat) {
      unchanged += 1;
      continue;
    }

    const item: PriceCheckItem = {
      item_name: newBucket.name,
      basis,
      unit,
      previous_unit: oldUnit,
      current_unit: newUnit,
      unit_changed: oldUnit !== null && newUnit !== null && oldUnit !== newUnit,
      previous_quantity: oldQuantity,
      current_quantity: newQuantity,
      previous_amount: round2(oldBucket.amount),
      current_amount: round2(newBucket.amount),
      previous_price: oldPrice,
      current_price: newPrice,
      change_amount: changeAmount,
      change_pct: changePct,
    };

    if (changeAmount > 0) increases.push(item);
    else decreases.push(item);
  }

  // 涨得最多的排前面；降价按跌幅从小到大排（跌得最狠的在前）
  increases.sort(
    (a, b) => (b.change_pct ?? -Infinity) - (a.change_pct ?? -Infinity) || b.change_amount - a.change_amount
  );
  decreases.sort(
    (a, b) => (a.change_pct ?? Infinity) - (b.change_pct ?? Infinity) || a.change_amount - b.change_amount
  );

  let onlyPrevious = 0;
  for (const key of before.keys()) {
    if (!after.has(key)) onlyPrevious += 1;
  }
  let onlyCurrent = 0;
  for (const key of after.keys()) {
    if (!before.has(key)) onlyCurrent += 1;
  }

  return {
    summary: {
      previous_items: before.size,
      current_items: after.size,
      matched,
      increased: increases.length,
      decreased: decreases.length,
      unchanged,
      only_previous: onlyPrevious,
      only_current: onlyCurrent,
    },
    average_increase_pct: averagePct(increases),
    average_decrease_pct: averagePct(decreases),
    increases: increases.slice(0, limit),
    decreases: decreases.slice(0, limit),
  };
}
