/**
 * 发票行项目：模型输出 → 结构化明细 → 入库。
 *
 * 行项目只服务价格历史与明细展示，不进入任何会计汇总。
 * 单行解析失败只丢这一行，不能让整张票入库失败。
 */

import type { InvoiceRecordLineRow } from "../db/types";
import { normalizeUnit, unitPriceFromAmount } from "./units";

/** 一张发票最多接受的明细行数，与对账单识别保持一致 */
export const MAX_INVOICE_LINES = 60;

export type InvoiceLineType = "item" | "freight" | "discount" | "deposit" | "fee";

const LINE_TYPES: ReadonlySet<string> = new Set([
  "item",
  "freight",
  "discount",
  "deposit",
  "fee",
]);

const FREIGHT_RE = /运费|配送|物流|freight|shipping|delivery/i;
const DISCOUNT_RE = /折扣|优惠|减免|discount|rebate|promotion/i;
const DEPOSIT_RE = /押金|保证金|deposit/i;

export interface InvoiceLineDraft {
  itemName: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  amount: number;
  taxAmount: number | null;
  lineType: InvoiceLineType;
  confidence: number | null;
  rawLine: string | null;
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

function pick(raw: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
  }
  return null;
}

function inferLineType(rawType: unknown, name: string): InvoiceLineType {
  const explicit = toText(rawType)?.toLowerCase();
  if (explicit && LINE_TYPES.has(explicit)) return explicit as InvoiceLineType;
  if (FREIGHT_RE.test(name)) return "freight";
  if (DISCOUNT_RE.test(name)) return "discount";
  if (DEPOSIT_RE.test(name)) return "deposit";
  return "item";
}

/**
 * 规整一行明细。
 *
 * 没有商品名或没有有效金额的行直接丢弃：价格历史需要两者，
 * 留着空行只会让明细卡出现无法解释的记录。
 */
export function normalizeInvoiceLineDraft(
  raw: unknown
): InvoiceLineDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;

  const name = toText(pick(row, "item_name", "description", "name", "item"));
  if (!name) return null;

  const amount = toNumber(pick(row, "amount", "line_amount", "total"));
  if (amount === null || amount === 0) return null;

  const rawQuantity = toNumber(pick(row, "quantity", "qty"));
  const quantity = rawQuantity !== null && rawQuantity > 0 ? rawQuantity : null;

  const unit = normalizeUnit(pick(row, "unit", "uom"));

  const rawUnitPrice = toNumber(pick(row, "unit_price", "price", "unitPrice"));
  const unitPrice =
    rawUnitPrice !== null && rawUnitPrice > 0
      ? rawUnitPrice
      : quantity !== null
        ? unitPriceFromAmount(amount, quantity)
        : null;

  const rawTax = toNumber(pick(row, "tax_amount", "tax"));
  const rawConfidence = toNumber(pick(row, "confidence"));
  const confidence =
    rawConfidence === null ? null : Math.min(1, Math.max(0, rawConfidence));

  return {
    itemName: name.slice(0, 200),
    quantity,
    unit,
    unitPrice,
    amount: Math.round(amount * 100) / 100,
    taxAmount: rawTax === null ? null : Math.round(rawTax * 100) / 100,
    lineType: inferLineType(pick(row, "type", "line_type"), name),
    confidence,
    rawLine: toText(pick(row, "raw_line"))?.slice(0, 500) ?? null,
  };
}

/** 批量规整；非法行丢弃，总数截断到 60 */
export function normalizeInvoiceLines(rawLines: unknown): InvoiceLineDraft[] {
  if (!Array.isArray(rawLines)) return [];
  const out: InvoiceLineDraft[] = [];
  for (const raw of rawLines) {
    if (out.length >= MAX_INVOICE_LINES) break;
    const line = normalizeInvoiceLineDraft(raw);
    if (line) out.push(line);
  }
  return out;
}

/**
 * 红票的明细翻成与票面同号。
 *
 * 模型读红票时常把每行读成正数，而抬头金额存的是负数；
 * 不翻符号，明细合计校验会永远报警，明细卡也和票面总额对不上。
 * 用取反而不是 -ABS，是为了保留折扣行原来的方向。
 */
export function flipLineSigns(lines: InvoiceLineDraft[]): InvoiceLineDraft[] {
  return lines.map((line) => ({
    ...line,
    amount: -line.amount,
    taxAmount: line.taxAmount === null ? null : -line.taxAmount,
  }));
}

export interface LineCheck {
  sum: number;
  total: number | null;
  ok: boolean;
  diff: number | null;
}

/**
 * 明细合计与票面总额的校验。
 *
 * 容差取 max(0.02, 总额 × 1%)：税额舍入、折扣行写法差异都可能造成几分钱偏差，
 * 但差出一整行时必须提示，否则价格历史会悄悄缺项。
 */
export function summarizeLineCheck(
  lines: Array<{ amount: number }>,
  headerAmount: number | null
): LineCheck {
  const sum = Math.round(lines.reduce((s, l) => s + Number(l.amount || 0), 0) * 100) / 100;
  if (headerAmount === null || !Number.isFinite(headerAmount)) {
    return { sum, total: null, ok: true, diff: null };
  }
  const total = Math.round(headerAmount * 100) / 100;
  const diff = Math.round((sum - total) * 100) / 100;
  const tolerance = Math.max(0.02, Math.abs(total) * 0.01);
  return { sum, total, ok: Math.abs(diff) <= tolerance, diff };
}

export interface InsertLinesInput {
  recordId: string;
  userId: string;
  projectId: string;
  lines: InvoiceLineDraft[];
  createdAt: string;
}

/** 一次写入整张票的明细；调用方捕获异常，避免明细失败拖垮抬头记录 */
export async function insertRecordLines(
  db: D1Database,
  input: InsertLinesInput
): Promise<number> {
  if (input.lines.length === 0) return 0;

  const stmts = input.lines.map((line, i) =>
    db
      .prepare(
        `INSERT INTO invoice_record_lines
           (id, record_id, user_id, project_id, line_no, item_name, quantity, unit,
            unit_price, amount, tax_amount, line_type, confidence, raw_line, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        input.recordId,
        input.userId,
        input.projectId,
        i + 1,
        line.itemName,
        line.quantity,
        line.unit,
        line.unitPrice,
        line.amount,
        line.taxAmount,
        line.lineType,
        line.confidence,
        line.rawLine,
        input.createdAt
      )
  );

  await db.batch(stmts);
  return stmts.length;
}

/** 详情页按行号读取明细 */
export async function loadRecordLines(
  db: D1Database,
  recordId: string,
  userId: string
): Promise<InvoiceRecordLineRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, record_id, user_id, project_id, line_no, item_name, quantity,
              unit, unit_price, amount, tax_amount, line_type, confidence,
              raw_line, created_at
         FROM invoice_record_lines
        WHERE record_id = ? AND user_id = ?
        ORDER BY line_no`
    )
    .bind(recordId, userId)
    .all<InvoiceRecordLineRow>();
  return results ?? [];
}

/**
 * 价格历史的数据源：发票行项目 + 既有对账单行。
 *
 * 两者互不重叠——抬头记录的 item_name 恒为空，对账单行不在明细表里。
 * 红票与运费/折扣/押金等非商品行不参与价格曲线。
 */
export const PRICE_ROWS_SQL = `
  SELECT r.merchant_name, l.item_name, l.amount, l.quantity, l.unit, l.unit_price, r.invoice_date
    FROM invoice_record_lines l
    JOIN invoice_records r ON r.id = l.record_id
   WHERE l.project_id = ? AND l.user_id = ? AND r.direction = 'out'
     AND COALESCE(r.invoice_status, 'normal') <> 'red'
     AND l.line_type = 'item' AND l.item_name IS NOT NULL AND l.item_name <> ''
     AND r.invoice_date >= ?
  UNION ALL
  SELECT merchant_name, item_name, amount, quantity, unit, unit_price, invoice_date
    FROM invoice_records
   WHERE project_id = ? AND user_id = ? AND direction = 'out'
     AND COALESCE(invoice_status, 'normal') <> 'red'
     AND item_name IS NOT NULL AND item_name <> ''
     AND invoice_date >= ?
  ORDER BY invoice_date`;

/** PRICE_ROWS_SQL 的绑定参数：两个来源各一份项目/用户/起始日期 */
export function priceRowsArgs(projectId: string, userId: string, since: string): string[] {
  return [projectId, userId, since, projectId, userId, since];
}
