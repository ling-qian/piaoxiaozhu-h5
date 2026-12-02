/**
 * 红票/贷项：金额符号、原票关联与待收提醒。
 *
 * 三条口径：
 *   1. 红票金额统一存负数，项目统计/报表/交付包求和时自动抵扣。
 *   2. 自动关联只在「同商户 + 同绝对金额 + ±90 天且唯一候选」时发生；
 *      多候选一律留空，由人工选，避免把月度同额账单连错。
 *   3. 待收提醒只是提醒，不产生会计记录；红票关联后按累计金额核销。
 */

import type { CreditExpectationRow, InvoiceRecordRow } from "../db/types";
import { normalizeMerchantName } from "./price-history";
import { nowIso } from "./time";

export type RelatedMatch = "auto_key" | "auto_amount" | "manual";

/** 红票金额统一为负；非红票原样返回 */
export function normalizeRedAmount(
  amount: number | null | undefined,
  status: string
): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return null;
  const n = Number(amount);
  if (status !== "red") return n;
  return -Math.abs(n);
}

export interface CreditCandidateQuery {
  merchantName: string | null;
  /** 红票的绝对金额 */
  amount: number | null;
  invoiceDate: string | null;
  /** 红票自身 id，排除自己 */
  excludeId: string;
  /** 日期窗口，默认 ±90 天 */
  days?: number;
}

export interface CreditHit {
  id: string;
  project_id: string;
  merchant_name: string | null;
  amount: number | null;
  invoice_date: string | null;
  created_at: string;
}

function normalizeMerchant(value: string | null | undefined): string {
  return normalizeMerchantName(value) ?? "";
}

/**
 * 找红票对应的原蓝票。
 *
 * 先按金额与日期窗口取候选，再在应用层按商户名归一化过滤；
 * 只有唯一候选才返回，多个候选交给人工。
 */
export async function findCreditOriginal(
  db: D1Database,
  userId: string,
  input: CreditCandidateQuery
): Promise<CreditHit | null> {
  const amount = input.amount === null ? null : Math.abs(Number(input.amount));
  const merchantKey = normalizeMerchant(input.merchantName);
  if (!merchantKey || amount === null || !Number.isFinite(amount) || amount <= 0) return null;

  const date = String(input.invoiceDate ?? "").slice(0, 10);
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date
    : new Date().toISOString().slice(0, 10);
  const days = input.days ?? 90;

  const { results } = await db
    .prepare(
      `SELECT id, project_id, merchant_name, amount, invoice_date, created_at
         FROM invoice_records
        WHERE user_id = ? AND id <> ?
          AND COALESCE(invoice_status, 'normal') = 'normal'
          AND amount IS NOT NULL AND ABS(ABS(amount) - ?) <= 0.01
          AND invoice_date IS NOT NULL AND invoice_date <> ''
          AND invoice_date BETWEEN date(?, ?) AND date(?, ?)
        ORDER BY created_at DESC
        LIMIT 30`
    )
    .bind(
      userId,
      input.excludeId,
      amount,
      anchor,
      `-${days} days`,
      anchor,
      `+${days} days`
    )
    .all<CreditHit>();

  const matches = (results ?? []).filter(
    (r) => normalizeMerchant(r.merchant_name) === merchantKey
  );
  return matches.length === 1 ? matches[0]! : null;
}

export interface RedDetail {
  related_record_id: string;
  related_match: string | null;
  related_project_id: string | null;
  related_merchant_name: string | null;
  related_invoice_date: string | null;
  related_amount: number | null;
}

/** 红票详情：原票在哪个项目、何时、金额多少 */
export async function loadRedDetail(
  db: D1Database,
  userId: string,
  record: InvoiceRecordRow
): Promise<RedDetail | null> {
  if (!record.related_record_id) return null;
  const row = await db
    .prepare(
      `SELECT r.related_record_id, r.related_match,
              o.project_id AS related_project_id,
              o.merchant_name AS related_merchant_name,
              o.invoice_date AS related_invoice_date,
              o.amount AS related_amount
         FROM invoice_records r
         JOIN invoice_records o ON o.id = r.related_record_id
        WHERE r.id = ? AND r.user_id = ?`
    )
    .bind(record.id, userId)
    .first<RedDetail>();
  return row ?? null;
}

export interface CreditLinkedRed {
  id: string;
  amount: number | null;
  invoice_date: string | null;
  created_at: string;
}

export interface CreditDetail {
  expectation_id: string;
  expected_amount: number | null;
  expected_date: string | null;
  status: string;
  note: string | null;
  received_amount: number;
  linked: CreditLinkedRed[];
}

/** 蓝票详情：待收提醒 + 已收到的红票 */
export async function loadCreditDetail(
  db: D1Database,
  userId: string,
  recordId: string
): Promise<CreditDetail | null> {
  const expectation = await db
    .prepare(
      `SELECT * FROM credit_expectations
        WHERE record_id = ? AND user_id = ? AND status IN ('open', 'received')
        ORDER BY created_at DESC LIMIT 1`
    )
    .bind(recordId, userId)
    .first<CreditExpectationRow>();

  const { results } = await db
    .prepare(
      `SELECT id, amount, invoice_date, created_at
         FROM invoice_records
        WHERE related_record_id = ? AND user_id = ? AND invoice_status = 'red'
        ORDER BY COALESCE(invoice_date, created_at)`
    )
    .bind(recordId, userId)
    .all<CreditLinkedRed>();

  const linked = results ?? [];
  if (!expectation && linked.length === 0) return null;

  const received = linked.reduce((s, r) => s + Math.abs(Number(r.amount ?? 0)), 0);
  return {
    expectation_id: expectation?.id ?? "",
    expected_amount: expectation?.expected_amount ?? null,
    expected_date: expectation?.expected_date ?? null,
    status: expectation?.status ?? "received",
    note: expectation?.note ?? null,
    received_amount: Math.round(received * 100) / 100,
    linked,
  };
}

/**
 * 重算蓝票的待收提醒。
 *
 * 已收红票累计达到预期金额（或未填预期金额）时标记 received；
 * 解除关联后累计不足会重新打开。
 */
export async function refreshCreditExpectation(
  db: D1Database,
  userId: string,
  recordId: string
): Promise<void> {
  const expectation = await db
    .prepare(
      `SELECT * FROM credit_expectations
        WHERE record_id = ? AND user_id = ? AND status IN ('open', 'received')
        ORDER BY created_at DESC LIMIT 1`
    )
    .bind(recordId, userId)
    .first<CreditExpectationRow>();
  if (!expectation) return;

  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(ABS(amount)), 0) AS received
         FROM invoice_records
        WHERE related_record_id = ? AND user_id = ? AND invoice_status = 'red'`
    )
    .bind(recordId, userId)
    .first<{ received: number }>();
  const received = Number(row?.received ?? 0);
  const expected = expectation.expected_amount;
  const fulfilled =
    received > 0 && (expected === null || received >= Number(expected) - 0.01);
  const next = fulfilled ? "received" : "open";

  if (next !== expectation.status) {
    await db
      .prepare("UPDATE credit_expectations SET status = ?, updated_at = ? WHERE id = ?")
      .bind(next, nowIso(), expectation.id)
      .run();
  }
}

/** 手动关联红票与原票；两个方向都要校验归属与状态 */
export async function linkRedRecord(
  db: D1Database,
  userId: string,
  redId: string,
  originalId: string
): Promise<boolean> {
  if (redId === originalId) return false;

  const red = await db
    .prepare("SELECT id, invoice_status FROM invoice_records WHERE id = ? AND user_id = ?")
    .bind(redId, userId)
    .first<{ id: string; invoice_status: string }>();
  if (!red || red.invoice_status !== "red") return false;

  const original = await db
    .prepare("SELECT id, invoice_status FROM invoice_records WHERE id = ? AND user_id = ?")
    .bind(originalId, userId)
    .first<{ id: string; invoice_status: string }>();
  if (!original || original.invoice_status === "red") return false;

  await db
    .prepare(
      `UPDATE invoice_records
          SET related_record_id = ?, related_match = 'manual', updated_at = ?
        WHERE id = ? AND user_id = ?`
    )
    .bind(originalId, nowIso(), redId, userId)
    .run();

  await refreshCreditExpectation(db, userId, originalId);
  return true;
}

/** 解除关联；旧原票的待收提醒要重新打开 */
export async function unlinkRedRecord(
  db: D1Database,
  userId: string,
  redId: string
): Promise<boolean> {
  const red = await db
    .prepare(
      `SELECT id, related_record_id FROM invoice_records
        WHERE id = ? AND user_id = ? AND invoice_status = 'red'`
    )
    .bind(redId, userId)
    .first<{ id: string; related_record_id: string | null }>();
  if (!red) return false;

  const originalId = red.related_record_id;
  await db
    .prepare(
      `UPDATE invoice_records
          SET related_record_id = NULL, related_match = NULL, updated_at = ?
        WHERE id = ? AND user_id = ?`
    )
    .bind(nowIso(), redId, userId)
    .run();

  if (originalId) await refreshCreditExpectation(db, userId, originalId);
  return true;
}

export interface CreditSummary {
  unmatched_red: Array<{
    id: string;
    merchant_name: string | null;
    amount: number | null;
    invoice_date: string | null;
    created_at: string;
  }>;
  unmatched_count: number;
  open_expectations: Array<{
    id: string;
    record_id: string;
    merchant_name: string | null;
    expected_amount: number | null;
    expected_date: string | null;
    received_amount: number;
    overdue: boolean;
  }>;
  open_count: number;
  overdue_count: number;
  received_month_count: number;
}

/** 项目页「红票与贷项」卡片 */
export async function creditSummary(
  db: D1Database,
  userId: string,
  projectId: string,
  month: string
): Promise<CreditSummary> {
  const today = nowIso().slice(0, 10);

  const unmatched = await db
    .prepare(
      `SELECT id, merchant_name, amount, invoice_date, created_at
         FROM invoice_records
        WHERE user_id = ? AND project_id = ? AND invoice_status = 'red'
          AND related_record_id IS NULL
        ORDER BY created_at DESC
        LIMIT 10`
    )
    .bind(userId, projectId)
    .all<CreditSummary["unmatched_red"][number]>();

  const unmatchedCount = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM invoice_records
        WHERE user_id = ? AND project_id = ? AND invoice_status = 'red'
          AND related_record_id IS NULL`
    )
    .bind(userId, projectId)
    .first<{ n: number }>();

  const open = await db
    .prepare(
      `SELECT e.id, e.record_id, e.expected_amount, e.expected_date,
              r.merchant_name,
              COALESCE((
                SELECT SUM(ABS(x.amount)) FROM invoice_records x
                 WHERE x.related_record_id = e.record_id AND x.invoice_status = 'red'
              ), 0) AS received_amount
         FROM credit_expectations e
         JOIN invoice_records r ON r.id = e.record_id
        WHERE e.user_id = ? AND e.project_id = ? AND e.status = 'open'
        ORDER BY (e.expected_date IS NULL), e.expected_date ASC
        LIMIT 10`
    )
    .bind(userId, projectId)
    .all<{
      id: string;
      record_id: string;
      expected_amount: number | null;
      expected_date: string | null;
      merchant_name: string | null;
      received_amount: number;
    }>();

  const stats = await db
    .prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN expected_date IS NOT NULL AND expected_date < ? THEN 1 ELSE 0 END), 0) AS overdue
         FROM credit_expectations
        WHERE user_id = ? AND project_id = ? AND status = 'open'`
    )
    .bind(today, userId, projectId)
    .first<{ n: number; overdue: number }>();

  const received = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM invoice_records
        WHERE user_id = ? AND project_id = ? AND invoice_status = 'red'
          AND related_record_id IS NOT NULL AND substr(created_at, 1, 7) = ?`
    )
    .bind(userId, projectId, month)
    .first<{ n: number }>();

  return {
    unmatched_red: unmatched.results ?? [],
    unmatched_count: Number(unmatchedCount?.n ?? 0),
    open_expectations: (open.results ?? []).map((r) => ({
      ...r,
      received_amount: Number(r.received_amount ?? 0),
      overdue: Boolean(r.expected_date && r.expected_date < today),
    })),
    open_count: Number(stats?.n ?? 0),
    overdue_count: Number(stats?.overdue ?? 0),
    received_month_count: Number(received?.n ?? 0),
  };
}
