"use server";

/**
 * 低置信度复核队列。
 *
 * 项目页只取前几条做入口；复核页取全量并做批量确认/忽略。
 */

import { apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";

export type ReviewReason =
  | "low_confidence"
  | "missing_amount"
  | "missing_merchant"
  | "missing_date"
  | "non_invoice"
  | "suspected_duplicate"
  | "unmatched_red";

export interface ReviewQueueItemView {
  id: string;
  merchantName: string;
  amount: number | null;
  invoiceDate: string | null;
  direction: string;
  confidence: number | null;
  reasons: ReviewReason[];
  duplicateProjectName: string | null;
  createdAt: string;
}

export interface ReviewQueueView {
  total: number;
  counts: Record<ReviewReason, number>;
  items: ReviewQueueItemView[];
}

interface ReviewQueuePayload {
  total: number;
  counts: Record<string, number>;
  items: Array<{
    id: string;
    merchant_name: string | null;
    amount: number | null;
    invoice_date: string | null;
    direction: string;
    confidence: number | null;
    reasons: string[];
    duplicate_project_name: string | null;
    created_at: string;
  }>;
}

export async function getReviewQueue(
  projectId: string,
  limit = 200
): Promise<ReviewQueueView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<ReviewQueuePayload>(
      `/api/projects/${projectId}/review-queue?limit=${limit}`
    );
    return {
      total: data.total ?? 0,
      counts: {
        low_confidence: data.counts?.low_confidence ?? 0,
        missing_amount: data.counts?.missing_amount ?? 0,
        missing_merchant: data.counts?.missing_merchant ?? 0,
        missing_date: data.counts?.missing_date ?? 0,
        non_invoice: data.counts?.non_invoice ?? 0,
        suspected_duplicate: data.counts?.suspected_duplicate ?? 0,
        unmatched_red: data.counts?.unmatched_red ?? 0,
      },
      items: (data.items ?? []).map((r) => ({
        id: r.id,
        merchantName: r.merchant_name ?? "",
        amount: r.amount,
        invoiceDate: r.invoice_date,
        direction: r.direction,
        confidence: r.confidence,
        reasons: (r.reasons ?? []) as ReviewReason[],
        duplicateProjectName: r.duplicate_project_name,
        createdAt: r.created_at,
      })),
    };
  } catch {
    return null;
  }
}

/** 返回实际处理条数；失败返回 -1，页面据此提示 */
export async function bulkReview(
  projectId: string,
  ids: string[],
  action: "confirm" | "ignore"
): Promise<number> {
  const session = await auth();
  if (!session?.user) return -1;

  try {
    const data = await apiFetch<{ changed: number }>(
      `/api/projects/${projectId}/review-queue/bulk`,
      { method: "POST", body: { ids, action } }
    );
    return data.changed ?? 0;
  } catch {
    return -1;
  }
}
