"use server";

/**
 * 红票/贷项与待收提醒。
 *
 * 项目页读汇总；结果页做手动关联与提醒维护。
 */

import { apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";

export interface CreditSummaryView {
  unmatchedRed: Array<{
    id: string;
    merchantName: string;
    amount: number;
    invoiceDate: string | null;
    createdAt: string;
  }>;
  unmatchedCount: number;
  openExpectations: Array<{
    id: string;
    recordId: string;
    merchantName: string;
    expectedAmount: number | null;
    expectedDate: string | null;
    receivedAmount: number;
    overdue: boolean;
  }>;
  openCount: number;
  overdueCount: number;
  receivedMonthCount: number;
}

export interface CreditCandidateView {
  id: string;
  merchantName: string;
  amount: number;
  invoiceDate: string | null;
  invoiceNo: string | null;
  projectId: string;
  projectName: string;
}

interface SummaryPayload {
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

interface CandidatePayload {
  id: string;
  merchant_name: string | null;
  amount: number | null;
  invoice_date: string | null;
  invoice_no: string | null;
  project_id: string;
  project_name: string;
}

export async function getCreditSummary(
  projectId: string
): Promise<CreditSummaryView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<SummaryPayload>(
      `/api/projects/${projectId}/credit-summary`
    );
    return {
      unmatchedRed: (data.unmatched_red ?? []).map((r) => ({
        id: r.id,
        merchantName: r.merchant_name ?? "",
        amount: Number(r.amount ?? 0),
        invoiceDate: r.invoice_date,
        createdAt: r.created_at,
      })),
      unmatchedCount: data.unmatched_count ?? 0,
      openExpectations: (data.open_expectations ?? []).map((e) => ({
        id: e.id,
        recordId: e.record_id,
        merchantName: e.merchant_name ?? "",
        expectedAmount: e.expected_amount,
        expectedDate: e.expected_date,
        receivedAmount: Number(e.received_amount ?? 0),
        overdue: Boolean(e.overdue),
      })),
      openCount: data.open_count ?? 0,
      overdueCount: data.overdue_count ?? 0,
      receivedMonthCount: data.received_month_count ?? 0,
    };
  } catch {
    return null;
  }
}

export async function getCreditCandidates(
  recordId: string,
  keyword?: string
): Promise<CreditCandidateView[]> {
  const session = await auth();
  if (!session?.user) return [];

  try {
    const q = keyword?.trim() ? `?q=${encodeURIComponent(keyword.trim())}` : "";
    const data = await apiFetch<{ items: CandidatePayload[] }>(
      `/api/records/${recordId}/credit-candidates${q}`
    );
    return (data.items ?? []).map((r) => ({
      id: r.id,
      merchantName: r.merchant_name ?? "",
      amount: Number(r.amount ?? 0),
      invoiceDate: r.invoice_date,
      invoiceNo: r.invoice_no,
      projectId: r.project_id,
      projectName: r.project_name,
    }));
  } catch {
    return [];
  }
}

export async function linkRedRecord(recordId: string, originalId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/records/${recordId}/red-link`, {
      method: "POST",
      body: { related_record_id: originalId },
    });
    return true;
  } catch {
    return false;
  }
}

export async function unlinkRedRecord(recordId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/records/${recordId}/red-link`, { method: "DELETE" });
    return true;
  } catch {
    return false;
  }
}

export interface ExpectationInput {
  expectedAmount?: number | null;
  expectedDate?: string | null;
  note?: string | null;
}

export interface CreditExpectationView {
  id: string;
  expectedAmount: number | null;
  expectedDate: string | null;
}

export async function createCreditExpectation(
  recordId: string,
  input: ExpectationInput
): Promise<CreditExpectationView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<{
      id: string;
      expected_amount: number | null;
      expected_date: string | null;
    }>(`/api/records/${recordId}/credit-expectation`, {
      method: "POST",
      body: {
        expected_amount: input.expectedAmount ?? null,
        expected_date: input.expectedDate ?? null,
        note: input.note ?? null,
      },
    });
    return {
      id: data.id,
      expectedAmount: data.expected_amount,
      expectedDate: data.expected_date,
    };
  } catch {
    return null;
  }
}

export async function cancelCreditExpectation(id: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/credit-expectations/${id}`, { method: "DELETE" });
    return true;
  } catch {
    return false;
  }
}
