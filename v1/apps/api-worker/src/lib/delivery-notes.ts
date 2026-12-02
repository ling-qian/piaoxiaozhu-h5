/**
 * 送货/退货/补送单：手动登记、与发票行自动/手工勾稽。
 *
 * 三条边界：
 *   1. 单据不是会计记录，只做差异提示，不改发票金额与报表。
 *   2. 自动匹配只在「同商户 + 同商品 + 日期窗口内唯一候选」时发生；
 *      数量不同的唯一候选标为 mismatch，交给人工确认。
 *   3. 退货单只匹配红票行；送货/补送单只匹配普通发票行。
 */

import type { DeliveryNoteLineRow, DeliveryNoteRow } from "../db/types";
import { normalizeMerchantName } from "./price-history";
import { nowIso } from "./time";
import { normalizeUnit, unitPriceFromAmount } from "./units";

export const DELIVERY_KINDS = ["delivery", "return", "redelivery"] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

export const MAX_DELIVERY_LINES = 60;
export const MATCH_WINDOW_DAYS = 45;
export const INVOICED_NOT_DELIVERED_DAYS = 90;

export type MatchStatus = "unmatched" | "matched" | "mismatch";

export interface DeliveryLineDraft {
  itemName: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  amount: number | null;
}

export interface InvoiceLineCandidate {
  id: string;
  record_id: string;
  merchant_name: string | null;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  amount: number | null;
  invoice_date: string | null;
}

export interface DeliveryLineDraftInput {
  item_name: string;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number | null;
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toText(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** 商品名归一：大小写、全角、连续空白不应对不上 */
export function normalizeItemName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return s || null;
}

/** 规整整行；没有商品名或既无数量也无金额的行丢弃 */
export function normalizeDeliveryLine(raw: unknown): DeliveryLineDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const name = toText(row.item_name ?? row.itemName ?? row.description);
  if (!name) return null;

  const quantityRaw = toNumber(row.quantity ?? row.qty);
  const quantity = quantityRaw !== null && quantityRaw > 0 ? quantityRaw : null;
  const unitPriceRaw = toNumber(row.unit_price ?? row.unitPrice ?? row.price);
  const amountRaw = toNumber(row.amount ?? row.line_amount ?? row.total);

  let unitPrice = unitPriceRaw !== null && unitPriceRaw > 0 ? unitPriceRaw : null;
  let amount = amountRaw;

  if (amount === null && unitPrice !== null && quantity !== null) {
    amount = Math.round(unitPrice * quantity * 100) / 100;
  }
  if (unitPrice === null && amount !== null && quantity !== null) {
    unitPrice = unitPriceFromAmount(amount, quantity);
  }
  if (amount === null && quantity === null) return null;

  return {
    itemName: name.slice(0, 200),
    quantity,
    unit: normalizeUnit(row.unit ?? row.uom),
    unitPrice,
    amount: amount === null ? null : Math.round(amount * 100) / 100,
  };
}

export function normalizeDeliveryLines(rawLines: unknown): DeliveryLineDraft[] {
  if (!Array.isArray(rawLines)) return [];
  const out: DeliveryLineDraft[] = [];
  for (const raw of rawLines) {
    if (out.length >= MAX_DELIVERY_LINES) break;
    const line = normalizeDeliveryLine(raw);
    if (line) out.push(line);
  }
  return out;
}

function sameQuantity(a: number | null, b: number | null): boolean | null {
  if (a === null || b === null) return null;
  return Math.abs(a - b) <= 0.01;
}

/**
 * 在候选里选唯一匹配。
 *
 * 数量相同的候选优先；只有一个候选但数量不同时标 mismatch。
 * 多个同数量候选一律留空，避免把月度同款商品连错。
 */
export function chooseInvoiceLine(
  line: DeliveryLineDraft,
  noteMerchant: string | null,
  candidates: InvoiceLineCandidate[]
): { candidate: InvoiceLineCandidate; status: MatchStatus } | null {
  const merchantKey = normalizeMerchantName(noteMerchant);
  const itemKey = normalizeItemName(line.itemName);
  if (!merchantKey || !itemKey) return null;

  const filtered = candidates.filter(
    (c) =>
      normalizeMerchantName(c.merchant_name) === merchantKey &&
      normalizeItemName(c.item_name) === itemKey
  );
  if (filtered.length === 0) return null;

  const exact = filtered.filter((c) => sameQuantity(line.quantity, c.quantity) === true);
  if (exact.length === 1) return { candidate: exact[0]!, status: "matched" };
  if (exact.length > 1) return null;

  if (filtered.length === 1) {
    const same = sameQuantity(line.quantity, filtered[0]!.quantity);
    return { candidate: filtered[0]!, status: same === false ? "mismatch" : "matched" };
  }
  return null;
}

export interface CreateDeliveryNoteInput {
  userId: string;
  projectId: string;
  kind: DeliveryKind;
  merchantName: string | null;
  noteNo: string | null;
  noteDate: string | null;
  amount: number | null;
  note: string | null;
  lines: DeliveryLineDraft[];
}

/** 新建单据与行项目；行项目按登记顺序写 line_no */
export async function createDeliveryNote(
  db: D1Database,
  input: CreateDeliveryNoteInput
): Promise<{ id: string; lineCount: number }> {
  const id = crypto.randomUUID();
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO delivery_notes
         (id, user_id, project_id, kind, merchant_name, note_no, note_date,
          amount, note, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
    )
    .bind(
      id,
      input.userId,
      input.projectId,
      input.kind,
      input.merchantName,
      input.noteNo,
      input.noteDate,
      input.amount,
      input.note,
      ts,
      ts
    )
    .run();

  if (input.lines.length > 0) {
    const stmts = input.lines.map((line, i) =>
      db
        .prepare(
          `INSERT INTO delivery_note_lines
             (id, note_id, user_id, project_id, line_no, item_name, quantity,
              unit, unit_price, amount, match_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?)`
        )
        .bind(
          crypto.randomUUID(),
          id,
          input.userId,
          input.projectId,
          i + 1,
          line.itemName,
          line.quantity,
          line.unit,
          line.unitPrice,
          line.amount,
          ts
        )
    );
    await db.batch(stmts);
  }

  return { id, lineCount: input.lines.length };
}

async function loadCandidates(
  db: D1Database,
  userId: string,
  projectId: string,
  kind: DeliveryKind,
  noteDate: string
): Promise<InvoiceLineCandidate[]> {
  const status = kind === "return" ? "red" : "normal";
  const { results } = await db
    .prepare(
      `SELECT l.id, l.record_id, r.merchant_name, l.item_name, l.quantity,
              l.unit, l.amount, r.invoice_date
         FROM invoice_record_lines l
         JOIN invoice_records r ON r.id = l.record_id
        WHERE l.user_id = ? AND l.project_id = ? AND l.line_type = 'item'
          AND r.direction = 'out'
          AND COALESCE(r.invoice_status, 'normal') = ?
          AND r.invoice_date IS NOT NULL AND r.invoice_date <> ''
          AND r.invoice_date BETWEEN date(?, ?) AND date(?, ?)
        ORDER BY ABS(julianday(r.invoice_date) - julianday(?))
        LIMIT 100`
    )
    .bind(
      userId,
      projectId,
      status,
      noteDate,
      `-${MATCH_WINDOW_DAYS} days`,
      noteDate,
      `+${MATCH_WINDOW_DAYS} days`,
      noteDate
    )
    .all<InvoiceLineCandidate>();
  return results ?? [];
}

/** 对一张单据的未匹配行重新跑自动匹配；只写有唯一候选的行 */
export async function autoMatchNote(
  db: D1Database,
  userId: string,
  noteId: string
): Promise<number> {
  const note = await db
    .prepare(
      "SELECT * FROM delivery_notes WHERE id = ? AND user_id = ? AND status = 'open'"
    )
    .bind(noteId, userId)
    .first<DeliveryNoteRow>();
  if (!note || !note.note_date) return 0;

  const { results } = await db
    .prepare(
      `SELECT * FROM delivery_note_lines
        WHERE note_id = ? AND user_id = ? AND match_status = 'unmatched'
        ORDER BY line_no`
    )
    .bind(noteId, userId)
    .all<DeliveryNoteLineRow>();
  const lines = results ?? [];
  if (lines.length === 0) return 0;

  const candidates = await loadCandidates(
    db,
    userId,
    note.project_id,
    note.kind as DeliveryKind,
    note.note_date
  );
  let matched = 0;
  for (const line of lines) {
    const hit = chooseInvoiceLine(
      {
        itemName: line.item_name,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: line.unit_price,
        amount: line.amount,
      },
      note.merchant_name,
      candidates
    );
    if (!hit) continue;

    await db
      .prepare(
        `UPDATE delivery_note_lines
            SET invoice_line_id = ?, invoice_record_id = ?, match_status = ?
          WHERE id = ? AND user_id = ?`
      )
      .bind(hit.candidate.id, hit.candidate.record_id, hit.status, line.id, userId)
      .run();
    matched += 1;
  }
  return matched;
}

/** 整项目重跑未匹配行，按单据逐张处理 */
export async function rematchProject(
  db: D1Database,
  userId: string,
  projectId: string
): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT note_id FROM delivery_note_lines
        WHERE user_id = ? AND project_id = ? AND match_status = 'unmatched'`
    )
    .bind(userId, projectId)
    .all<{ note_id: string }>();
  let total = 0;
  for (const row of results ?? []) {
    total += await autoMatchNote(db, userId, row.note_id);
  }
  return total;
}

/**
 * 新发票入账后补跑一次匹配。
 *
 * 只处理仍为 unmatched 的送货/退货/补送行，已匹配的不动；
 * 勾稽只是提示，失败只记日志，不能拖垮入账。
 */
export async function rematchAfterInvoice(
  db: D1Database,
  userId: string,
  projectId: string
): Promise<number> {
  try {
    return await rematchProject(db, userId, projectId);
  } catch (e) {
    console.warn("[delivery-notes] 新发票入账后自动匹配失败:", e);
    return 0;
  }
}

/** 手工关联：校验归属、项目与单据类型（退货只能关联红票） */
export async function linkDeliveryLine(
  db: D1Database,
  userId: string,
  lineId: string,
  invoiceLineId: string
): Promise<boolean> {
  const line = await db
    .prepare(
      `SELECT dl.*, n.kind, n.project_id AS note_project_id
         FROM delivery_note_lines dl
         JOIN delivery_notes n ON n.id = dl.note_id
        WHERE dl.id = ? AND dl.user_id = ?`
    )
    .bind(lineId, userId)
    .first<DeliveryNoteLineRow & { kind: string; note_project_id: string }>();
  if (!line) return false;

  const invoiceLine = await db
    .prepare(
      `SELECT l.id, l.record_id, l.quantity, r.invoice_status, r.project_id, r.user_id
         FROM invoice_record_lines l
         JOIN invoice_records r ON r.id = l.record_id
        WHERE l.id = ? AND l.user_id = ?`
    )
    .bind(invoiceLineId, userId)
    .first<{
      id: string;
      record_id: string;
      quantity: number | null;
      invoice_status: string | null;
      project_id: string;
      user_id: string;
    }>();
  if (!invoiceLine) return false;
  if (invoiceLine.project_id !== line.project_id) return false;

  const status = invoiceLine.invoice_status ?? "normal";
  if (line.kind === "return" ? status !== "red" : status === "red") return false;

  const same = sameQuantity(line.quantity, invoiceLine.quantity);
  const matchStatus: MatchStatus = same === false ? "mismatch" : "matched";

  await db
    .prepare(
      `UPDATE delivery_note_lines
          SET invoice_line_id = ?, invoice_record_id = ?, match_status = ?
        WHERE id = ? AND user_id = ?`
    )
    .bind(invoiceLine.id, invoiceLine.record_id, matchStatus, lineId, userId)
    .run();
  return true;
}

export async function unlinkDeliveryLine(
  db: D1Database,
  userId: string,
  lineId: string
): Promise<boolean> {
  const line = await db
    .prepare("SELECT id FROM delivery_note_lines WHERE id = ? AND user_id = ?")
    .bind(lineId, userId)
    .first<{ id: string }>();
  if (!line) return false;

  await db
    .prepare(
      `UPDATE delivery_note_lines
          SET invoice_line_id = NULL, invoice_record_id = NULL, match_status = 'unmatched'
        WHERE id = ? AND user_id = ?`
    )
    .bind(lineId, userId)
    .run();
  return true;
}

export async function deleteDeliveryNote(
  db: D1Database,
  userId: string,
  noteId: string
): Promise<boolean> {
  const note = await db
    .prepare("SELECT id FROM delivery_notes WHERE id = ? AND user_id = ?")
    .bind(noteId, userId)
    .first<{ id: string }>();
  if (!note) return false;

  await db
    .prepare("DELETE FROM delivery_note_lines WHERE note_id = ? AND user_id = ?")
    .bind(noteId, userId)
    .run();
  await db
    .prepare("DELETE FROM delivery_notes WHERE id = ? AND user_id = ?")
    .bind(noteId, userId)
    .run();
  return true;
}

export interface DeliveryLineView extends DeliveryNoteLineRow {
  note_kind: string;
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

export interface InvoiceLineView {
  id: string;
  record_id: string;
  merchant_name: string | null;
  invoice_date: string | null;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  amount: number | null;
}

export interface DuplicateRedelivery {
  invoice_line_id: string;
  invoice_record_id: string;
  item_name: string | null;
  quantity: number | null;
  merchant_name: string | null;
  invoice_date: string | null;
  note_kinds: string[];
  line_ids: string[];
}

export interface ReconciliationSummary {
  notes: number;
  delivered_not_invoiced: number;
  invoiced_not_delivered: number;
  return_not_credited: number;
  mismatches: number;
  duplicate_redelivery: number;
}

export interface Reconciliation {
  summary: ReconciliationSummary;
  notes: Array<DeliveryNoteRow & { lines: DeliveryLineView[] }>;
  delivered_not_invoiced: DeliveryLineView[];
  invoiced_not_delivered: InvoiceLineView[];
  return_not_credited: DeliveryLineView[];
  mismatches: DeliveryLineView[];
  duplicate_redelivery: DuplicateRedelivery[];
}

/** 项目页/勾稽页共用：一次取全量差异与单据 */
export async function loadReconciliation(
  db: D1Database,
  userId: string,
  projectId: string
): Promise<Reconciliation> {
  const noteRows = await db
    .prepare(
      `SELECT * FROM delivery_notes
        WHERE user_id = ? AND project_id = ? AND status = 'open'
        ORDER BY COALESCE(note_date, created_at) DESC
        LIMIT 100`
    )
    .bind(userId, projectId)
    .all<DeliveryNoteRow>();
  const notes = noteRows.results ?? [];

  const lineRows = await db
    .prepare(
      `SELECT dl.*,
              n.kind AS note_kind, n.note_no, n.note_date,
              n.merchant_name AS note_merchant_name,
              r.merchant_name AS invoice_merchant_name,
              r.invoice_date, r.invoice_status,
              il.item_name AS invoice_item_name,
              il.quantity AS invoice_quantity,
              il.amount AS invoice_amount
         FROM delivery_note_lines dl
         JOIN delivery_notes n ON n.id = dl.note_id
         LEFT JOIN invoice_records r ON r.id = dl.invoice_record_id
         LEFT JOIN invoice_record_lines il ON il.id = dl.invoice_line_id
        WHERE dl.user_id = ? AND dl.project_id = ? AND n.status = 'open'
        ORDER BY dl.note_id, dl.line_no`
    )
    .bind(userId, projectId)
    .all<DeliveryLineView>();
  const lines = lineRows.results ?? [];

  const linesByNote = new Map<string, DeliveryLineView[]>();
  for (const line of lines) {
    const arr = linesByNote.get(line.note_id) ?? [];
    arr.push(line);
    linesByNote.set(line.note_id, arr);
  }

  const deliveredNotInvoiced = lines.filter(
    (l) => l.note_kind === "delivery" && l.match_status === "unmatched"
  );
  const returnNotCredited = lines.filter(
    (l) => l.note_kind === "return" && l.match_status === "unmatched"
  );
  const mismatches = lines.filter((l) => l.match_status === "mismatch");

  // 同一发票行被多条送货/补送行关联，且其中至少一条来自补送单
  const byInvoiceLine = new Map<string, DeliveryLineView[]>();
  for (const line of lines) {
    if (!line.invoice_line_id) continue;
    if (line.note_kind !== "delivery" && line.note_kind !== "redelivery") continue;
    const arr = byInvoiceLine.get(line.invoice_line_id) ?? [];
    arr.push(line);
    byInvoiceLine.set(line.invoice_line_id, arr);
  }
  const duplicateRedelivery: DuplicateRedelivery[] = [];
  for (const [invoiceLineId, group] of byInvoiceLine) {
    if (group.length < 2) continue;
    if (!group.some((l) => l.note_kind === "redelivery")) continue;
    const first = group[0]!;
    duplicateRedelivery.push({
      invoice_line_id: invoiceLineId,
      invoice_record_id: first.invoice_record_id ?? "",
      item_name: first.invoice_item_name ?? first.item_name,
      quantity: first.invoice_quantity ?? first.quantity,
      merchant_name: first.invoice_merchant_name,
      invoice_date: first.invoice_date,
      note_kinds: group.map((l) => l.note_kind),
      line_ids: group.map((l) => l.id),
    });
  }

  const hasDeliveryNotes = notes.some(
    (n) => n.kind === "delivery" || n.kind === "redelivery"
  );
  let invoicedNotDelivered: InvoiceLineView[] = [];
  if (hasDeliveryNotes) {
    const since = new Date(Date.now() - INVOICED_NOT_DELIVERED_DAYS * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rows = await db
      .prepare(
        `SELECT l.id, l.record_id, r.merchant_name, r.invoice_date,
                l.item_name, l.quantity, l.unit, l.amount
           FROM invoice_record_lines l
           JOIN invoice_records r ON r.id = l.record_id
          WHERE l.user_id = ? AND l.project_id = ? AND l.line_type = 'item'
            AND r.direction = 'out'
            AND COALESCE(r.invoice_status, 'normal') = 'normal'
            AND r.invoice_date IS NOT NULL AND r.invoice_date >= ?
            AND NOT EXISTS (
              SELECT 1 FROM delivery_note_lines dl
               WHERE dl.invoice_line_id = l.id
            )
          ORDER BY r.invoice_date DESC
          LIMIT 50`
      )
      .bind(userId, projectId, since)
      .all<InvoiceLineView>();
    invoicedNotDelivered = rows.results ?? [];
  }

  return {
    summary: {
      notes: notes.length,
      delivered_not_invoiced: deliveredNotInvoiced.length,
      invoiced_not_delivered: invoicedNotDelivered.length,
      return_not_credited: returnNotCredited.length,
      mismatches: mismatches.length,
      duplicate_redelivery: duplicateRedelivery.length,
    },
    notes: notes.map((note) => ({ ...note, lines: linesByNote.get(note.id) ?? [] })),
    delivered_not_invoiced: deliveredNotInvoiced,
    invoiced_not_delivered: invoicedNotDelivered,
    return_not_credited: returnNotCredited,
    mismatches,
    duplicate_redelivery: duplicateRedelivery,
  };
}

/** 手工关联候选：同项目发票行，按商品名/供应商过滤 */
export async function loadInvoiceLineCandidates(
  db: D1Database,
  userId: string,
  projectId: string,
  keyword: string,
  kind: DeliveryKind
): Promise<InvoiceLineView[]> {
  const status = kind === "return" ? "red" : "normal";
  const args: unknown[] = [userId, projectId, status];
  const where: string[] = [
    "l.user_id = ?",
    "l.project_id = ?",
    "COALESCE(r.invoice_status, 'normal') = ?",
    "l.line_type = 'item'",
    "r.direction = 'out'",
  ];
  if (keyword.trim()) {
    where.push("(l.item_name LIKE ? OR r.merchant_name LIKE ?)");
    args.push(`%${keyword.trim()}%`, `%${keyword.trim()}%`);
  }
  const { results } = await db
    .prepare(
      `SELECT l.id, l.record_id, r.merchant_name, r.invoice_date,
              l.item_name, l.quantity, l.unit, l.amount
         FROM invoice_record_lines l
         JOIN invoice_records r ON r.id = l.record_id
        WHERE ${where.join(" AND ")}
        ORDER BY COALESCE(r.invoice_date, '') DESC
        LIMIT 20`
    )
    .bind(...args)
    .all<InvoiceLineView>();
  return results ?? [];
}
