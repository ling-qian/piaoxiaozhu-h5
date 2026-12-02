/**
 * 票据查重：三字段业务键 + 旧指纹兼容。
 *
 * 为什么不再只用 invoice_fingerprint：
 *   · 强指纹 `type|code|no` 不含日期与金额，跨年同号会误报；
 *   · 弱指纹要求税号 + 日期 + 金额，缺一项就完全查不了；
 *   · 全电发票只剩 20 位号码，最容易拿到的三字段是「号码 + 日期 + 价税合计」。
 *
 * dedupe_key 用明文规范化串，不哈希：可索引、可回填、可排障。
 * 旧指纹保留，只用于「对方还没有 dedupe_key」的历史记录。
 */

import { normalizeIdentity } from "./invoice-identity";

export type InvoiceStatus = "normal" | "red";
export type DuplicateMatch = "dedupe_key" | "legacy_fingerprint";

export interface DedupeKeyInput {
  invoiceNo?: string | null;
  invoiceDate?: string | null;
  amountCents?: number | null;
}

export interface DuplicateHit {
  id: string;
  project_id: string;
  project_name: string;
  created_at: string;
  invoice_date: string | null;
  amount: number | null;
  match: DuplicateMatch;
}

/** 发票号去分隔符、统一大写；与旧指纹使用同一套规范化 */
export function normalizeInvoiceNo(value?: string | null): string {
  return normalizeIdentity(value);
}

/**
 * 构造三字段查重键。
 *
 * 只接受正数金额：红冲/退款不参与查重，避免把负数票当成重复。
 * 日期必须是 YYYY-MM-DD；识别结果里的时间部分直接截掉。
 */
export function buildDedupeKey(input: DedupeKeyInput): string | null {
  const no = normalizeInvoiceNo(input.invoiceNo);
  const date = String(input.invoiceDate ?? "").slice(0, 10);
  const cents = input.amountCents === null || input.amountCents === undefined
    ? null
    : Math.round(Number(input.amountCents));

  if (!no) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (cents === null || !Number.isFinite(cents) || cents <= 0) return null;

  return `v1|${no}|${date}|${cents}`;
}

const RED_PATTERNS = [
  /红字/,
  /红冲/,
  /负数发票/,
  /credit\s*note/i,
  /credit\s*memo/i,
];

/**
 * 只按票面文字判断红冲，不按负金额。
 *
 * 负金额也可能是退款、折扣或录入错误；把它们一律当红冲，
 * 会让正常的退款支出逃过查重。宁可漏标，也不误伤。
 */
export function detectInvoiceStatus(rawText?: string | null): InvoiceStatus {
  if (!rawText) return "normal";
  return RED_PATTERNS.some((re) => re.test(rawText)) ? "red" : "normal";
}

/**
 * 找第一条重复记录。
 *
 * 新记录优先用 dedupe_key；只有对方 dedupe_key 为 NULL（历史数据）时，
 * 才回退 invoice_fingerprint。这样新数据不会因为跨年同号误报，
 * 历史数据又不会在回填前失去查重能力。
 */
export async function findDuplicateRecord(
  db: D1Database,
  userId: string,
  opts: {
    dedupeKey?: string | null;
    fingerprint?: string | null;
    excludeId?: string | null;
  }
): Promise<DuplicateHit | null> {
  const { dedupeKey, fingerprint } = opts;
  const excludeId = opts.excludeId ?? "";

  if (!dedupeKey && !fingerprint) return null;

  const base = `
    SELECT r.id, r.project_id, p.name AS project_name, r.created_at,
           r.invoice_date, r.amount,
           CASE WHEN r.dedupe_key = ? THEN 'dedupe_key' ELSE 'legacy_fingerprint' END AS match
    FROM invoice_records r
    JOIN projects p ON p.id = r.project_id
    WHERE r.user_id = ?
      AND r.id <> ?
      AND COALESCE(r.invoice_status, 'normal') <> 'red'
      AND `;

  const sql = dedupeKey
    ? `${base}(r.dedupe_key = ? OR (r.dedupe_key IS NULL AND r.invoice_fingerprint = ?))
       ORDER BY r.created_at ASC LIMIT 1`
    : `${base}r.invoice_fingerprint = ?
       ORDER BY r.created_at ASC LIMIT 1`;

  const stmt = dedupeKey
    ? db.prepare(sql).bind(dedupeKey, userId, excludeId, dedupeKey, fingerprint ?? null)
    : db.prepare(sql).bind(fingerprint, userId, excludeId, fingerprint);

  const row = await stmt.first<DuplicateHit>();
  if (!row) return null;
  return {
    ...row,
    match: row.match === "dedupe_key" ? "dedupe_key" : "legacy_fingerprint",
  };
}
