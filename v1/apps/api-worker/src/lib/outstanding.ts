/**
 * 待补票据：所有「支出但没有发票号、也没有文件」的记录，按月份与供应商聚合。
 *
 * 这是项目页最该天天看的一张清单：会计月底追的往往不是数字，而是这几张票。
 * 判定口径与交付包的 missing_invoice 完全一致（共用 isMissingInvoice），
 * 否则同一笔支出会在两处得出不同结论。
 */

import { dateOf, isMissingInvoice, toCents, yuan, type PackRecord } from "./pack";

export interface OutstandingSupplier {
  /** 供应商名；null 表示记录里没填 */
  name: string | null;
  count: number;
  amount: number;
}

export interface OutstandingMonth {
  /** YYYY-MM；null 表示记录没有日期 */
  month: string | null;
  count: number;
  amount: number;
  /** 按金额从高到低，最多 20 个供应商 */
  suppliers: OutstandingSupplier[];
}

export interface OutstandingPayload {
  currency: string;
  total_count: number;
  total_amount: number;
  /** 记录超过上限时只聚合最近 1000 笔，总数与总金额仍是全量 */
  truncated: boolean;
  months: OutstandingMonth[];
}

/** 聚合上限：项目级别的缺票记录通常几十条，1000 足够，也防止一次返回过大 */
export const MAX_OUTSTANDING_ROWS = 1000;
const MAX_SUPPLIERS_PER_MONTH = 20;

function monthOf(r: PackRecord): string | null {
  const date = dateOf(r);
  return /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : null;
}

export function buildOutstanding(
  records: PackRecord[],
  currency: string,
  limit: number = MAX_OUTSTANDING_ROWS
): OutstandingPayload {
  const missing = records.filter(isMissingInvoice);

  // 总数与总金额按全量算；月份明细只取最近的若干笔
  const totalCents = missing.reduce((sum, r) => sum + toCents(r.amount), 0);

  const sorted = [...missing].sort((a, b) => {
    const da = dateOf(a);
    const db = dateOf(b);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return db.localeCompare(da);
  });
  const rows = sorted.slice(0, Math.max(1, limit));

  const groups = new Map<
    string,
    {
      month: string | null;
      cents: number;
      count: number;
      suppliers: Map<string | null, { count: number; cents: number }>;
    }
  >();

  for (const r of rows) {
    const month = monthOf(r);
    const key = month ?? "undated";
    const group = groups.get(key) ?? {
      month,
      cents: 0,
      count: 0,
      suppliers: new Map<string | null, { count: number; cents: number }>(),
    };

    const cents = toCents(r.amount);
    group.cents += cents;
    group.count += 1;

    const supplier = (r.merchant_name ?? "").trim() || null;
    const s = group.suppliers.get(supplier) ?? { count: 0, cents: 0 };
    s.count += 1;
    s.cents += cents;
    group.suppliers.set(supplier, s);

    groups.set(key, group);
  }

  const months = [...groups.values()]
    .sort((a, b) => {
      // 有日期的月份倒序，未填日期永远排最后
      if (!a.month) return 1;
      if (!b.month) return -1;
      return b.month.localeCompare(a.month);
    })
    .map((g) => ({
      month: g.month,
      count: g.count,
      amount: yuan(g.cents),
      suppliers: [...g.suppliers.entries()]
        .map(([name, s]) => ({ name, count: s.count, amount: yuan(s.cents) }))
        .sort((a, b) => b.amount - a.amount || b.count - a.count)
        .slice(0, MAX_SUPPLIERS_PER_MONTH),
    }));

  return {
    currency,
    total_count: missing.length,
    total_amount: yuan(totalCents),
    truncated: missing.length > rows.length,
    months,
  };
}
