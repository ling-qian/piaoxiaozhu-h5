/**
 * 重复付款：同一供应商、同一金额、30 天内出现多笔。
 *
 * 和「同一发票号」是两类问题：发票号重复是同一张票被录了两次；
 * 这里抓的是两张不同的票（甚至没有票）付了同样的钱。两条结论会同时出现在
 * 交付包里，所以调用方要把已按发票号报过的记录排除，避免同一笔钱被数两遍。
 *
 * 房租、工资、水电、平台佣金按月同额支付是正常的，不参与判断。
 * 宁可漏报，也不要让用户每个月都看到一条「重复付款的房租」。
 */

import { normalizeMerchantName } from "./price-history";

export interface PaymentCandidate {
  id: string;
  direction?: string | null;
  amount: number | null;
  invoice_date: string | null;
  merchant_name: string | null;
  category_l1?: string | null;
  /** normal / red；红票是抵扣，不是付款 */
  invoice_status?: string | null;
  /** 人工放行「不是重复」的时间；非空时不参与重复付款判断 */
  duplicate_released_at?: string | null;
}

export interface DuplicatePayment<T extends PaymentCandidate> {
  /** 供应商显示名，取该组第一条记录的原始写法 */
  merchant: string;
  /** 单笔金额，单位分；组内每笔相同 */
  unit_cents: number;
  records: T[];
}

/** 30 天内指两笔日期相差不超过 30 天（含第 30 天） */
const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

/** 周期性账单：同额本就该每月出现一次，报出来全是误报 */
const PERIODIC_CATEGORIES = new Set([
  "房租",
  "工资",
  "水电",
  "水电燃气",
  "平台佣金",
  "rent",
  "payroll",
  "utilities",
  "platform fee",
  "platform fees",
]);

/** 解析 YYYY-MM-DD 为 UTC 毫秒；不存在的日期（如 2026-02-31）返回 null */
function dayMs(value: string | null | undefined): number | null {
  const date = String(value ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  // Date.parse 对部分越界日期会宽容地顺延，用回写校验挡掉
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
}

function categoryKey(value: string | null | undefined): string {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

/**
 * 找出重复付款候选组。
 *
 * 按「归一后的供应商 + 精确到分的金额」分组，组内按日期排序后切成簇：
 * 每簇从第一条记录起算 30 天，超出就另起一簇。这样不会因为记录逐笔间隔
 * 都小于 30 天而把半年的记录串成一条。
 *
 * @param excludeIds 已按其他规则报过的记录，不再参与
 */
export function findDuplicatePayments<T extends PaymentCandidate>(
  records: T[],
  excludeIds: ReadonlySet<string> = new Set()
): DuplicatePayment<T>[] {
  const groups = new Map<
    string,
    { merchant: string; unitCents: number; items: Array<{ record: T; time: number }> }
  >();

  for (const record of records) {
    if (record.direction === "income") continue;
    if (record.invoice_status === "red") continue;
    if (record.duplicate_released_at) continue;
    if (excludeIds.has(record.id)) continue;
    if (PERIODIC_CATEGORIES.has(categoryKey(record.category_l1))) continue;

    const amount = Number(record.amount ?? 0);
    const unitCents = Math.round(amount * 100);
    if (!Number.isFinite(unitCents) || unitCents <= 0) continue;

    const merchantKey = normalizeMerchantName(record.merchant_name);
    if (!merchantKey) continue;

    const time = dayMs(record.invoice_date);
    if (time === null) continue;

    const key = `${merchantKey}\u0000${unitCents}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        merchant: String(record.merchant_name).normalize("NFKC").replace(/\s+/g, " ").trim(),
        unitCents,
        items: [],
      };
      groups.set(key, group);
    }
    group.items.push({ record, time });
  }

  const out: DuplicatePayment<T>[] = [];
  for (const group of groups.values()) {
    if (group.items.length < 2) continue;
    group.items.sort((a, b) => a.time - b.time);

    let cluster: typeof group.items = [];
    let anchor = 0;
    const flush = () => {
      if (cluster.length < 2) return;
      out.push({
        merchant: group.merchant,
        unit_cents: group.unitCents,
        records: cluster.map((item) => item.record),
      });
    };

    for (const item of group.items) {
      if (cluster.length === 0) {
        cluster = [item];
        anchor = item.time;
      } else if (item.time - anchor <= WINDOW_DAYS * DAY_MS) {
        cluster.push(item);
      } else {
        flush();
        cluster = [item];
        anchor = item.time;
      }
    }
    flush();
  }

  // 涉及金额大的排前面：都要核对时，先看贵的那组
  return out.sort(
    (a, b) =>
      b.unit_cents * b.records.length - a.unit_cents * a.records.length ||
      a.merchant.localeCompare(b.merchant)
  );
}
