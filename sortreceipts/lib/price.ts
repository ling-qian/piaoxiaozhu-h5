/**
 * 供应商价格历史的前端小工具。
 *
 * 只放能在测试里跑的纯函数。聚合后的数字一律由后端给，前端不重算，
 * 否则页面和分享出去的口径会分叉。
 */

/** 环比文案：null 表示上个月没有可比数据，显示破折号而不是 0% */
export function formatChangePct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

/**
 * 涨跌配色。对采购方来说涨价是坏消息，所以 up 用红色、down 用绿色。
 * 没有可比数据时不着色，避免把「不知道」画成「没变化」。
 */
export function changeTone(pct: number | null): "up" | "down" | "flat" | "none" {
  if (pct === null || !Number.isFinite(pct)) return "none";
  if (pct > 0) return "up";
  if (pct < 0) return "down";
  return "flat";
}
