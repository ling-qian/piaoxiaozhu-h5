/**
 * 数量单位与单价的小工具。
 *
 * 账单上的单位写法很散：case / cases / Case、lb / lbs / pound、枚 / 箱。
 * 归一化只做「明显是同一个单位」的合并，不做单位换算——把「箱」换成「枚」
 * 需要包装规格，而包装规格本身经常变，换错比不换更糟。
 */

/** 常见复数与缩写映射到同一个短标签 */
const UNIT_ALIASES: Record<string, string> = {
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  gram: "g",
  grams: "g",
  ounce: "oz",
  ounces: "oz",
  gallon: "gal",
  gallons: "gal",
  liter: "l",
  litre: "l",
  liters: "l",
  litres: "l",
  cases: "case",
  boxes: "box",
  packs: "pack",
  bags: "bag",
  ea: "each",
  pcs: "pc",
  piece: "pc",
  pieces: "pc",
  bottles: "bottle",
  btls: "bottle",
  btl: "bottle",
  cans: "can",
  cartons: "carton",
  ctns: "carton",
  units: "unit",
};

/** 单位归一：大小写、全角、末尾标点都不该造成两条曲线 */
export function normalizeUnit(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[.\s]+$/g, "");

  if (!s) return null;
  return UNIT_ALIASES[s] ?? s.slice(0, 16);
}

/**
 * 单价 = 金额 ÷ 数量。
 *
 * 保留 4 位小数：按 oz / 枚计价时，两位小数会把 0.12 和 0.13 抹成同一个数。
 */
export function unitPriceFromAmount(amount: number, quantity: number): number | null {
  if (!Number.isFinite(amount) || !Number.isFinite(quantity)) return null;
  if (amount <= 0 || quantity <= 0) return null;
  return Math.round((amount / quantity) * 10000) / 10000;
}
