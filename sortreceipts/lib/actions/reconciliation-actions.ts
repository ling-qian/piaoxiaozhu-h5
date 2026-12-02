"use server";

/**
 * 送货/退货/补送勾稽。
 *
 * 项目页读差异计数；勾稽页做单据登记、手工关联与重新匹配。
 * 单据不是会计记录，这里的所有写操作都不影响发票金额。
 */

import { apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";

export type DeliveryKind = "delivery" | "return" | "redelivery";
export type MatchStatus = "unmatched" | "matched" | "mismatch";

export interface ReconciliationSummaryView {
  notes: number;
  delivered_not_invoiced: number;
  invoiced_not_delivered: number;
  return_not_credited: number;
  mismatches: number;
  duplicate_redelivery: number;
}

export interface DeliveryLineView {
  id: string;
  noteId: string;
  lineNo: number;
  itemName: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  amount: number | null;
  invoiceLineId: string | null;
  invoiceRecordId: string | null;
  matchStatus: MatchStatus;
  noteKind: DeliveryKind;
  noteNo: string | null;
  noteDate: string | null;
  noteMerchantName: string | null;
  invoiceMerchantName: string | null;
  invoiceDate: string | null;
  invoiceStatus: string | null;
  invoiceItemName: string | null;
  invoiceQuantity: number | null;
  invoiceAmount: number | null;
}

export interface InvoiceLineView {
  id: string;
  recordId: string;
  merchantName: string | null;
  invoiceDate: string | null;
  itemName: string | null;
  quantity: number | null;
  unit: string | null;
  amount: number | null;
}

export interface DuplicateRedeliveryView {
  invoiceLineId: string;
  invoiceRecordId: string;
  itemName: string | null;
  quantity: number | null;
  merchantName: string | null;
  invoiceDate: string | null;
  noteKinds: DeliveryKind[];
  lineIds: string[];
}

export interface DeliveryNoteView {
  id: string;
  kind: DeliveryKind;
  merchantName: string | null;
  noteNo: string | null;
  noteDate: string | null;
  amount: number | null;
  note: string | null;
  createdAt: string;
  lines: DeliveryLineView[];
}

export interface ReconciliationView {
  summary: ReconciliationSummaryView;
  notes: DeliveryNoteView[];
  deliveredNotInvoiced: DeliveryLineView[];
  invoicedNotDelivered: InvoiceLineView[];
  returnNotCredited: DeliveryLineView[];
  mismatches: DeliveryLineView[];
  duplicateRedelivery: DuplicateRedeliveryView[];
}

interface RawDeliveryLine {
  id: string;
  note_id: string;
  line_no: number;
  item_name: string;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number | null;
  invoice_line_id: string | null;
  invoice_record_id: string | null;
  match_status: MatchStatus;
  note_kind: DeliveryKind;
  note_no: string | null;
  note_date: string | null;
  note_merchant_name: string | null;
  invoice_merchant_name: string | null;
  invoice_date: string | null;
  invoice_status: string | null;
  invoice_item_name: string | null;
  invoice_quantity: number | null;
  invoice_amount: number | null;
}

interface RawInvoiceLine {
  id: string;
  record_id: string;
  merchant_name: string | null;
  invoice_date: string | null;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  amount: number | null;
}

interface RawReconciliation {
  summary: ReconciliationSummaryView;
  notes: Array<{
    id: string;
    kind: DeliveryKind;
    merchant_name: string | null;
    note_no: string | null;
    note_date: string | null;
    amount: number | null;
    note: string | null;
    created_at: string;
    lines: RawDeliveryLine[];
  }>;
  delivered_not_invoiced: RawDeliveryLine[];
  invoiced_not_delivered: RawInvoiceLine[];
  return_not_credited: RawDeliveryLine[];
  mismatches: RawDeliveryLine[];
  duplicate_redelivery: Array<{
    invoice_line_id: string;
    invoice_record_id: string;
    item_name: string | null;
    quantity: number | null;
    merchant_name: string | null;
    invoice_date: string | null;
    note_kinds: DeliveryKind[];
    line_ids: string[];
  }>;
}

function toLine(raw: RawDeliveryLine): DeliveryLineView {
  return {
    id: raw.id,
    noteId: raw.note_id,
    lineNo: raw.line_no,
    itemName: raw.item_name,
    quantity: raw.quantity,
    unit: raw.unit,
    unitPrice: raw.unit_price,
    amount: raw.amount,
    invoiceLineId: raw.invoice_line_id,
    invoiceRecordId: raw.invoice_record_id,
    matchStatus: raw.match_status,
    noteKind: raw.note_kind,
    noteNo: raw.note_no,
    noteDate: raw.note_date,
    noteMerchantName: raw.note_merchant_name,
    invoiceMerchantName: raw.invoice_merchant_name,
    invoiceDate: raw.invoice_date,
    invoiceStatus: raw.invoice_status,
    invoiceItemName: raw.invoice_item_name,
    invoiceQuantity: raw.invoice_quantity,
    invoiceAmount: raw.invoice_amount,
  };
}

function toInvoiceLine(raw: RawInvoiceLine): InvoiceLineView {
  return {
    id: raw.id,
    recordId: raw.record_id,
    merchantName: raw.merchant_name,
    invoiceDate: raw.invoice_date,
    itemName: raw.item_name,
    quantity: raw.quantity,
    unit: raw.unit,
    amount: raw.amount,
  };
}

export async function getReconciliation(projectId: string): Promise<ReconciliationView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<RawReconciliation>(`/api/projects/${projectId}/reconciliation`);
    return {
      summary: data.summary,
      notes: (data.notes ?? []).map((n) => ({
        id: n.id,
        kind: n.kind,
        merchantName: n.merchant_name,
        noteNo: n.note_no,
        noteDate: n.note_date,
        amount: n.amount,
        note: n.note,
        createdAt: n.created_at,
        lines: (n.lines ?? []).map(toLine),
      })),
      deliveredNotInvoiced: (data.delivered_not_invoiced ?? []).map(toLine),
      invoicedNotDelivered: (data.invoiced_not_delivered ?? []).map(toInvoiceLine),
      returnNotCredited: (data.return_not_credited ?? []).map(toLine),
      mismatches: (data.mismatches ?? []).map(toLine),
      duplicateRedelivery: (data.duplicate_redelivery ?? []).map((d) => ({
        invoiceLineId: d.invoice_line_id,
        invoiceRecordId: d.invoice_record_id,
        itemName: d.item_name,
        quantity: d.quantity,
        merchantName: d.merchant_name,
        invoiceDate: d.invoice_date,
        noteKinds: d.note_kinds ?? [],
        lineIds: d.line_ids ?? [],
      })),
    };
  } catch {
    return null;
  }
}

export interface DeliveryLineInput {
  itemName: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  amount: number | null;
}

export interface CreateDeliveryNoteInput {
  kind: DeliveryKind;
  merchantName: string | null;
  noteNo: string | null;
  noteDate: string | null;
  note: string | null;
  amount: number | null;
  lines: DeliveryLineInput[];
}

/** 成功返回单据 id、行数与自动匹配行数；失败返回 null */
export async function createDeliveryNote(
  projectId: string,
  input: CreateDeliveryNoteInput
): Promise<{ id: string; lineCount: number; matched: number } | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<{ id: string; line_count: number; matched: number }>(
      `/api/projects/${projectId}/delivery-notes`,
      {
        method: "POST",
        body: {
          kind: input.kind,
          merchant_name: input.merchantName,
          note_no: input.noteNo,
          note_date: input.noteDate,
          note: input.note,
          amount: input.amount,
          lines: input.lines.map((l) => ({
            item_name: l.itemName,
            quantity: l.quantity,
            unit: l.unit,
            unit_price: l.unitPrice,
            amount: l.amount,
          })),
        },
      }
    );
    return { id: data.id, lineCount: data.line_count, matched: data.matched };
  } catch {
    return null;
  }
}

export async function deleteDeliveryNote(noteId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/delivery-notes/${noteId}`, { method: "DELETE" });
    return true;
  } catch {
    return false;
  }
}

/** 返回本次新匹配的行数；失败返回 -1 */
export async function rematchProject(projectId: string): Promise<number> {
  const session = await auth();
  if (!session?.user) return -1;

  try {
    const data = await apiFetch<{ matched: number }>(
      `/api/projects/${projectId}/reconciliation/rematch`,
      { method: "POST" }
    );
    return data.matched ?? 0;
  } catch {
    return -1;
  }
}

export async function getDeliveryLineCandidates(
  lineId: string,
  keyword: string
): Promise<InvoiceLineView[] | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const q = encodeURIComponent(keyword.trim());
    const data = await apiFetch<{ items: RawInvoiceLine[] }>(
      `/api/delivery-lines/${lineId}/candidates?q=${q}`
    );
    return (data.items ?? []).map(toInvoiceLine);
  } catch {
    return null;
  }
}

export async function linkDeliveryLine(
  lineId: string,
  invoiceLineId: string
): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/delivery-lines/${lineId}/link`, {
      method: "POST",
      body: { invoice_line_id: invoiceLineId },
    });
    return true;
  } catch {
    return false;
  }
}

export async function unlinkDeliveryLine(lineId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/delivery-lines/${lineId}/link`, { method: "DELETE" });
    return true;
  } catch {
    return false;
  }
}
