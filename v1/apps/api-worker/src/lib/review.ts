/**
 * 低置信度复核队列。
 *
 * 队列不是「所有记录」，只收未处理且存在明确风险点的记录：
 * 低置信度、缺关键字段、模型说不是票据、疑似重复、红票未关联。
 * 手工修改过的记录由 PATCH 自动置为已确认，不会一直留在队列里。
 */

import type { InvoiceRecordRow } from "../db/types";

/** 低于该置信度进入复核；手工录入 confidence 为空，不参与判断 */
export const LOW_CONFIDENCE_THRESHOLD = 0.75;

export type ReviewReason =
  | "low_confidence"
  | "missing_amount"
  | "missing_merchant"
  | "missing_date"
  | "non_invoice"
  | "suspected_duplicate"
  | "unmatched_red";

export const REVIEW_REASONS: ReviewReason[] = [
  "low_confidence",
  "missing_amount",
  "missing_merchant",
  "missing_date",
  "non_invoice",
  "suspected_duplicate",
  "unmatched_red",
];

export interface ReviewQueueRow {
  id: string;
  project_id: string;
  merchant_name: string | null;
  amount: number | null;
  invoice_date: string | null;
  direction: string;
  confidence: number | null;
  reason: string | null;
  duplicate_of: string | null;
  duplicate_match: string | null;
  duplicate_released_at: string | null;
  duplicate_project_name: string | null;
  duplicate_created_at: string | null;
  invoice_status: string | null;
  related_record_id: string | null;
  is_invoice: number | null;
  created_at: string;
}

export interface ReviewQueueItem extends ReviewQueueRow {
  reasons: ReviewReason[];
}

export interface ReviewQueueCounts {
  low_confidence: number;
  missing_amount: number;
  missing_merchant: number;
  missing_date: number;
  non_invoice: number;
  suspected_duplicate: number;
  unmatched_red: number;
}

export interface ReviewQueue {
  total: number;
  counts: ReviewQueueCounts;
  items: ReviewQueueItem[];
}

function hasText(v: string | null | undefined): boolean {
  return !!v && v.trim().length > 0;
}

/** 单条记录命中的原因；用于详情/列表与队列结果保持一致 */
export function reviewReasons(row: {
  confidence: number | null;
  amount: number | null;
  merchant_name: string | null;
  invoice_date: string | null;
  is_invoice?: number | null;
  duplicate_of?: string | null;
  duplicate_released_at?: string | null;
  invoice_status?: string | null;
  related_record_id?: string | null;
}): ReviewReason[] {
  const reasons: ReviewReason[] = [];
  if (row.confidence !== null && row.confidence < LOW_CONFIDENCE_THRESHOLD) {
    reasons.push("low_confidence");
  }
  if (row.amount === null) reasons.push("missing_amount");
  if (!hasText(row.merchant_name)) reasons.push("missing_merchant");
  if (!hasText(row.invoice_date)) reasons.push("missing_date");
  if (row.is_invoice === 0) reasons.push("non_invoice");
  if (row.duplicate_of && !row.duplicate_released_at) reasons.push("suspected_duplicate");
  if (row.invoice_status === "red" && !row.related_record_id) reasons.push("unmatched_red");
  return reasons;
}

const BASE_WHERE = `r.user_id = ? AND r.project_id = ?
  AND COALESCE(r.review_status, 'pending') = 'pending'`;

const QUEUE_FILTER = `(
  (r.confidence IS NOT NULL AND r.confidence < ?)
  OR r.amount IS NULL
  OR r.merchant_name IS NULL OR TRIM(r.merchant_name) = ''
  OR r.invoice_date IS NULL OR r.invoice_date = ''
  OR r.is_invoice = 0
  OR (r.duplicate_of IS NOT NULL AND r.duplicate_released_at IS NULL)
  OR (r.invoice_status = 'red' AND r.related_record_id IS NULL)
)`;

function toCount(v: unknown): number {
  return Number(v ?? 0) || 0;
}

/**
 * 读取队列与原因计数。
 *
 * 计数与列表用同一套条件，避免卡片显示 5 条、点进去只有 3 条。
 */
export async function loadReviewQueue(
  db: D1Database,
  userId: string,
  projectId: string,
  limit = 200
): Promise<ReviewQueue> {
  const counts = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN r.confidence IS NOT NULL AND r.confidence < ? THEN 1 ELSE 0 END), 0) AS low_confidence,
              COALESCE(SUM(CASE WHEN r.amount IS NULL THEN 1 ELSE 0 END), 0) AS missing_amount,
              COALESCE(SUM(CASE WHEN r.merchant_name IS NULL OR TRIM(r.merchant_name) = '' THEN 1 ELSE 0 END), 0) AS missing_merchant,
              COALESCE(SUM(CASE WHEN r.invoice_date IS NULL OR r.invoice_date = '' THEN 1 ELSE 0 END), 0) AS missing_date,
              COALESCE(SUM(CASE WHEN r.is_invoice = 0 THEN 1 ELSE 0 END), 0) AS non_invoice,
              COALESCE(SUM(CASE WHEN r.duplicate_of IS NOT NULL AND r.duplicate_released_at IS NULL THEN 1 ELSE 0 END), 0) AS suspected_duplicate,
              COALESCE(SUM(CASE WHEN r.invoice_status = 'red' AND r.related_record_id IS NULL THEN 1 ELSE 0 END), 0) AS unmatched_red
         FROM invoice_records r
        WHERE ${BASE_WHERE} AND ${QUEUE_FILTER}`
    )
    .bind(LOW_CONFIDENCE_THRESHOLD, userId, projectId, LOW_CONFIDENCE_THRESHOLD)
    .first<{
      total: number;
      low_confidence: number;
      missing_amount: number;
      missing_merchant: number;
      missing_date: number;
      non_invoice: number;
      suspected_duplicate: number;
      unmatched_red: number;
    }>();

  const { results } = await db
    .prepare(
      `SELECT r.id, r.project_id, r.merchant_name, r.amount, r.invoice_date,
              r.direction, r.confidence, r.reason, r.duplicate_of, r.duplicate_match,
              r.duplicate_released_at, r.invoice_status, r.related_record_id, r.is_invoice, r.created_at,
              d.created_at AS duplicate_created_at,
              dp.name AS duplicate_project_name
         FROM invoice_records r
         LEFT JOIN invoice_records d ON d.id = r.duplicate_of
         LEFT JOIN projects dp ON dp.id = d.project_id
        WHERE ${BASE_WHERE} AND ${QUEUE_FILTER}
        ORDER BY r.created_at DESC
        LIMIT ?`
    )
    .bind(userId, projectId, LOW_CONFIDENCE_THRESHOLD, Math.min(Math.max(limit, 1), 500))
    .all<ReviewQueueRow>();

  const items = (results ?? []).map((row) => ({ ...row, reasons: reviewReasons(row) }));
  return {
    total: toCount(counts?.total),
    counts: {
      low_confidence: toCount(counts?.low_confidence),
      missing_amount: toCount(counts?.missing_amount),
      missing_merchant: toCount(counts?.missing_merchant),
      missing_date: toCount(counts?.missing_date),
      non_invoice: toCount(counts?.non_invoice),
      suspected_duplicate: toCount(counts?.suspected_duplicate),
      unmatched_red: toCount(counts?.unmatched_red),
    },
    items,
  };
}

export type ReviewAction = "confirm" | "ignore";

/** 批量确认/忽略；只处理本项目、仍为 pending 的记录 */
export async function bulkReviewRecords(
  db: D1Database,
  userId: string,
  projectId: string,
  ids: string[],
  action: ReviewAction,
  now: string
): Promise<number> {
  const unique = [...new Set(ids)].slice(0, 200);
  if (unique.length === 0) return 0;
  const placeholders = unique.map(() => "?").join(", ");
  const res = await db
    .prepare(
      `UPDATE invoice_records
          SET review_status = ?, reviewed_at = ?, updated_at = ?
        WHERE user_id = ? AND project_id = ?
          AND COALESCE(review_status, 'pending') = 'pending'
          AND id IN (${placeholders})`
    )
    .bind(
      action === "confirm" ? "confirmed" : "ignored",
      now,
      now,
      userId,
      projectId,
      ...unique
    )
    .run();
  return Number(res.meta?.changes ?? 0);
}

/** 详情接口透出复核状态；老数据没有该列时按 pending 处理 */
export function reviewStatusOf(row: Pick<InvoiceRecordRow, "review_status">): string {
  return row.review_status ?? "pending";
}
