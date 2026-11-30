/**
 * 供应商账单识别：一张月结单读出多行。
 *
 * 与 `ocr-vision.ts` 的区别只有一处：那边一次读一张小票、出一个金额，
 * 这边一次读一张对账单、出 N 行明细。两条通道共用同一个视觉模型，
 * 但提示词不同——把两种任务塞进一个提示词，模型会按更简单的那个输出。
 *
 * 失败语义与 `recognizeViaLLM` 保持一致（no_service / timeout / network /
 * bad_response），前端已经按这套分类写好了提示。
 */

import type { Locale } from "./locale";
import { CATEGORIES_EN, CATEGORIES_ZH } from "./ocr-vision";
import { normalizeUnit, unitPriceFromAmount } from "./units";

/** 一张对账单最多接受的明细行数。超过就截断，避免一条记录吃掉整月额度 */
export const MAX_BILL_LINES = 60;

export interface BillLine {
  lineNo: number;
  description: string | null;
  amount: number;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  taxAmount: number | null;
  date: string | null;
  categoryCode: string | null;
  categoryL1: string | null;
  categoryL2: string | null;
  confidence: number | null;
}

export interface BillDraft {
  supplierName: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  currency: string | null;
  totalAmount: number | null;
  taxAmount: number | null;
  lines: BillLine[];
  rawText: string | null;
  isBill: boolean;
  warning: string | null;
}

export type BillCallResult =
  | { ok: true; data: BillDraft }
  | { ok: false; failure: "no_service" | "timeout" | "network" | "bad_response"; message: string };

export function buildBillPrompt(locale: Locale): string {
  const isEn = locale === "en";
  const cats = isEn ? CATEGORIES_EN : CATEGORIES_ZH;
  return `You are a strict OCR engine for supplier statements (monthly bills from vendors).
Read the attached image and reply with ONLY a JSON object (no markdown, no explanation):
{
  "supplier_name": string | null,
  "period_start": "YYYY-MM-DD" | null,
  "period_end": "YYYY-MM-DD" | null,
  "currency": string | null,
  "total_amount": number | null,
  "tax_amount": number | null,
  "is_bill": boolean,
  "warning": string | null,
  "lines": [
    {
      "description": string | null,
      "amount": number | null,
      "quantity": number | null,
      "unit": string | null,
      "unit_price": number | null,
      "tax_amount": number | null,
      "date": "YYYY-MM-DD" | null,
      "category": {"code": string, "l1": string, "l2": string, "confidence": number} | null
    }
  ],
  "raw_text": string | null
}

Rules:
- Extract ONE entry per physical line item with its own amount. Do not merge rows.
- Keep description, quantity, weight, unit_price and amount from the SAME printed row. Never shift a description to another row when a cell is blank or unreadable.
- Skip summary rows such as subtotal, tax, fuel surcharge, delivery fee, processing fee, previous balance, or amount due.
- amount is a plain number in the currency printed on the document. Never invent a value; use null if unreadable.
- Pricing basis: statements often print both QTY and a WEIGHT (or SHIP WT) column plus a PER column.
  * If PER is /LB or /KG, use the printed weight as quantity, set unit to "lb" or "kg", and use the printed per-lb/kg price as unit_price.
  * If PER is /CS, /BOX, /BAG, /EA or another billing unit, use QTY as quantity, set unit to that billing unit, and use the printed price per that unit.
  * quantity and unit_price must always describe the same unit; never pair a case count with a per-lb price.
- QTY and PRICE are different things: quantity is how many units were bought, unit_price is money per unit. Never swap them. If one column reads 2 and the other reads 78.40, use the column headers to decide; under QTY and PRICE headers, quantity is 2 and unit_price is 78.40.
- Before finishing, check each row: for the same unit, quantity × unit_price should equal amount (small rounding is fine). Re-read the row when it does not.
- unit must be copied from the PER or unit column exactly as printed (CS, BOX, BAG, EA, 箱, 桶, 袋, 件...). Do not infer it from the product name or pack description, and do not swap similar characters such as 箱 and 桶.
- unit_price is the price for ONE unit of the same unit you put in "quantity". If it is not printed but quantity and amount are readable, compute amount ÷ quantity. Never invent a value.
- Do not convert units (do not turn cases into each, or lb into kg). Report what the invoice says.
- If the image is a single receipt rather than a statement, set is_bill=false and explain in warning, and still fill "lines" with the one receipt.
- category.code MUST be one of: ${cats.join(", ")}.
- category.l1 / l2 must be written in ${isEn ? "English" : "Simplified Chinese"}.
- Limit to the first ${MAX_BILL_LINES} line items. If there are more, set warning accordingly.
- raw_text: transcribe visible text, one line per row.`;
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  // 模型偶尔把金额写成 "42.50" 或 "$42.50"，只接受能干净转成数字的字符串
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toPositiveNumber(v: unknown): number | null {
  const n = toNumber(v);
  return n !== null && n > 0 ? n : null;
}

function normalizeLine(raw: any, index: number): BillLine | null {
  const amount = toNumber(raw?.amount);
  if (amount === null) return null;

  const tax = toNumber(raw?.tax_amount);
  const conf = raw?.category?.confidence;
  const category = raw?.category ?? null;
  const quantity = toPositiveNumber(raw?.quantity);
  const explicitUnitPrice = toPositiveNumber(raw?.unit_price);

  return {
    lineNo: index + 1,
    description: typeof raw?.description === "string" ? raw.description : null,
    amount,
    quantity,
    unit: normalizeUnit(raw?.unit),
    // 有数量时以金额为准重算，避免模型给的单价与行金额对不上
    unitPrice: quantity === null ? explicitUnitPrice : unitPriceFromAmount(amount, quantity),
    taxAmount: tax,
    date: typeof raw?.date === "string" ? raw.date : null,
    categoryCode: typeof category?.code === "string" ? category.code : null,
    categoryL1: typeof category?.l1 === "string" ? category.l1 : null,
    categoryL2: typeof category?.l2 === "string" ? category.l2 : null,
    confidence: Number.isFinite(conf) ? Math.min(Math.max(Number(conf), 0), 1) : null,
  };
}

export interface BillQualityIssue {
  code:
    | "dropped_amount"
    | "amount_mismatch"
    | "duplicate_row"
    | "suspicious_quantity"
    | "suspicious_price"
    | "lines_exceed_total";
  lineNo?: number;
  detail: string;
}

/** 按件/箱/袋计价的单位：这些单位下数量不该是小数，单价也不该低于 1 */
const PACKAGE_UNITS = new Set([
  "case", "box", "bag", "carton", "pack", "sac", "bg", "bx", "cs",
  "箱", "桶", "袋", "件", "包",
]);

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * 对模型原始输出做一致性校验。
 *
 * 刻意放在归一化之前：归一化会用「金额 ÷ 数量」重算单价，
 * 一旦重算，模型把数量与单价写反、或金额读错就再也看不出来。
 */
export function assessBillLines(rawLines: any[], totalAmount: number | null): BillQualityIssue[] {
  const issues: BillQualityIssue[] = [];
  let previousKey: string | null = null;
  let sum = 0;

  rawLines.slice(0, MAX_BILL_LINES).forEach((raw, index) => {
    const lineNo = index + 1;
    const amount = toNumber(raw?.amount);
    if (amount === null) {
      issues.push({ code: "dropped_amount", lineNo, detail: "amount unreadable" });
      return;
    }
    sum += amount;

    const quantity = toPositiveNumber(raw?.quantity);
    const unitPrice = toPositiveNumber(raw?.unit_price);
    const unit = normalizeUnit(raw?.unit);

    if (quantity !== null && unitPrice !== null) {
      const expected = round2(quantity * unitPrice);
      const tolerance = Math.max(0.02, Math.abs(amount) * 0.001);
      if (Math.abs(expected - amount) > tolerance) {
        issues.push({
          code: "amount_mismatch",
          lineNo,
          detail: `${quantity} × ${unitPrice} = ${expected} ≠ ${amount}`,
        });
      }
    }

    if (unit && PACKAGE_UNITS.has(unit) && quantity !== null) {
      if (!Number.isInteger(quantity) || quantity > 200) {
        issues.push({ code: "suspicious_quantity", lineNo, detail: `${quantity} ${unit}` });
      }
      if (unitPrice !== null && unitPrice < 1) {
        issues.push({ code: "suspicious_price", lineNo, detail: `${unitPrice} per ${unit}` });
      }
    }

    const description =
      typeof raw?.description === "string" ? raw.description.trim().toLowerCase() : "";
    if (description) {
      // 只抓相邻的完全重复行：模型偶尔会把最后一行重复输出一遍。
      // 相隔很远的同款同价可能是真实的两笔，不在这里误报。
      const key = `${description}\u0000${amount}`;
      if (key === previousKey) {
        issues.push({ code: "duplicate_row", lineNo, detail: description });
      }
      previousKey = key;
    } else {
      previousKey = null;
    }
  });

  // 明细合计不该超过票面总额；超过说明有重复行或金额读大
  if (totalAmount !== null && totalAmount > 0 && sum > totalAmount * 1.02) {
    issues.push({
      code: "lines_exceed_total",
      detail: `sum ${round2(sum)} > total ${totalAmount}`,
    });
  }

  return issues;
}

type BillAttempt =
  | { ok: true; data: BillDraft; issues: BillQualityIssue[] }
  | {
      ok: false;
      failure: "no_service" | "timeout" | "network" | "bad_response";
      message: string;
    };

/** 单次识别：调一个模型、解析 JSON、做一致性校验 */
async function callBillModel(
  imageUrl: string,
  env: { LLM_BASE_URL: string; LLM_API_KEY?: string },
  locale: Locale,
  opts: { model: string; maxTokens: number }
): Promise<BillAttempt> {
  const isEn = locale === "en";
  const url = `${env.LLM_BASE_URL.replace(/\/+$/, "")}/chat/completions`;
  // 与 ocr-vision 相同的退避节奏：1s 覆盖瞬时抖动，4s 覆盖一分钟窗口
  const BACKOFFS = [0, 1000, 4000];
  let lastError: { failure: "bad_response"; message: string } | null = null;

  for (const delay of BACKOFFS) {
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));

    let resp: Response;
    try {
      resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.LLM_API_KEY}`,
        },
        body: JSON.stringify({
          model: opts.model,
          temperature: 0,
          max_tokens: opts.maxTokens,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: buildBillPrompt(locale) },
                { type: "image_url", image_url: { url: imageUrl } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      const isTimeout = e instanceof Error && /timeout|abort/i.test(e.message);
      return {
        ok: false,
        failure: isTimeout ? "timeout" : "network",
        message: isTimeout
          ? isEn ? "Recognition timed out, please try again" : "识别超时，请重试"
          : isEn ? "Vision recognition service is unreachable" : "视觉识别服务连不通",
      };
    }

    if (resp.ok) {
      const body = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
      const content = body.choices?.[0]?.message?.content ?? "";
      const fenced = content.replace(/```(?:json)?\s*/g, "").trim();
      // 推理模型可能在 JSON 前后带解释文字，取最外层对象
      const start = fenced.indexOf("{");
      const end = fenced.lastIndexOf("}");
      const jsonText = start >= 0 && end > start ? fenced.slice(start, end + 1) : fenced;

      let parsed: any;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        console.error("[ocr-bill] 模型输出不是合法 JSON:", jsonText.slice(0, 300));
        return {
          ok: false,
          failure: "bad_response",
          message: isEn
            ? "Failed to parse the recognition result, please try again"
            : "识别结果解析失败，请重试",
        };
      }

      const rawLines: any[] = Array.isArray(parsed?.lines)
        ? parsed.lines.slice(0, MAX_BILL_LINES)
        : [];
      // 先按原始顺序解析，丢掉读不出金额的行，再重新连续编号：
      // 中间留空号会让「第 2 行缺失」看起来像丢了一笔钱。
      const lines: BillLine[] = rawLines
        .map((raw: any) => normalizeLine(raw, 0))
        .filter((l: BillLine | null): l is BillLine => l !== null)
        .map((l: BillLine, i: number) => ({ ...l, lineNo: i + 1 }));

      // 模型没给总额时用明细求和兜底。少一行就少一笔钱，
      // 所以这里只在总额缺失时使用，不用它覆盖模型读到的总额。
      const total =
        typeof parsed?.total_amount === "number" && Number.isFinite(parsed.total_amount)
          ? parsed.total_amount
          : lines.length > 0
            ? Math.round(lines.reduce((s: number, l: BillLine) => s + l.amount, 0) * 100) / 100
            : null;

      const data: BillDraft = {
        supplierName: typeof parsed?.supplier_name === "string" ? parsed.supplier_name : null,
        periodStart: typeof parsed?.period_start === "string" ? parsed.period_start : null,
        periodEnd: typeof parsed?.period_end === "string" ? parsed.period_end : null,
        currency: typeof parsed?.currency === "string" ? parsed.currency : null,
        totalAmount: total,
        taxAmount:
          parsed?.tax_amount === null || parsed?.tax_amount === undefined
            ? null
            : Number.isFinite(Number(parsed.tax_amount))
              ? Number(parsed.tax_amount)
              : null,
        lines,
        rawText: typeof parsed?.raw_text === "string" ? parsed.raw_text : null,
        isBill: parsed?.is_bill ?? true,
        warning: typeof parsed?.warning === "string" ? parsed.warning : null,
      };

      return { ok: true, data, issues: assessBillLines(rawLines, total) };
    }

    const text = (await resp.text()).slice(0, 200);
    console.error("[ocr-bill] 服务商返回", resp.status, text);
    if (resp.status !== 429 && resp.status < 500) {
      return {
        ok: false,
        failure: "bad_response",
        message: isEn
          ? `Recognition provider returned ${resp.status}: ${text.slice(0, 80)}`
          : `识别服务商返回 ${resp.status}：${text.slice(0, 80)}`,
      };
    }
    lastError = {
      failure: "bad_response",
      message: isEn
        ? `Recognition provider returned ${resp.status}`
        : `识别服务商返回 ${resp.status}`,
    };
  }

  return { ok: false, failure: lastError?.failure ?? "bad_response", message: lastError?.message ?? "识别失败" };
}

function withQualityWarning(
  draft: BillDraft,
  issues: BillQualityIssue[],
  locale: Locale
): BillDraft {
  if (issues.length === 0) return draft;
  const message =
    locale === "en"
      ? "Some lines may be inaccurate. Please check them before importing."
      : "部分行可能识别不准确，请在复核页核对后再入账";
  return { ...draft, warning: draft.warning ? `${draft.warning} ${message}` : message };
}

/** Flash 单张对账单 4000 token 够用；Pro 是推理模型，需要更大的预算 */
const FLASH_MAX_TOKENS = 4000;
const STRONG_MAX_TOKENS = 16_000;

export async function recognizeBillViaLLM(
  imageUrl: string,
  env: {
    LLM_BASE_URL: string;
    LLM_MODEL_NAME: string;
    LLM_STRONG_MODEL_NAME?: string;
    LLM_API_KEY?: string;
  },
  locale: Locale = "zh"
): Promise<BillCallResult> {
  const isEn = locale === "en";

  if (!env.LLM_API_KEY) {
    return {
      ok: false,
      failure: "no_service",
      message: isEn
        ? "LLM_API_KEY is not configured; vision recognition is unavailable"
        : "未配置 LLM_API_KEY，无法使用视觉识别",
    };
  }

  const primary = await callBillModel(imageUrl, env, locale, {
    model: env.LLM_MODEL_NAME,
    maxTokens: FLASH_MAX_TOKENS,
  });
  if (!primary.ok) return primary;

  const strongModel = (env.LLM_STRONG_MODEL_NAME ?? "").trim();
  const canEscalate =
    primary.issues.length > 0 && Boolean(strongModel) && strongModel !== env.LLM_MODEL_NAME;

  if (!canEscalate) {
    return { ok: true, data: withQualityWarning(primary.data, primary.issues, locale) };
  }

  const summary = primary.issues
    .map((issue) => `${issue.code}${issue.lineNo ? `#${issue.lineNo}` : ""}`)
    .join(", ");
  console.log(`[ocr-bill] 一致性校验未过（${summary}），升级到 ${strongModel}`);

  const startedAt = Date.now();
  const strong = await callBillModel(imageUrl, env, locale, {
    model: strongModel,
    maxTokens: STRONG_MAX_TOKENS,
  });
  console.log(`[ocr-bill] 升级识别完成，用时 ${Date.now() - startedAt}ms`);

  if (!strong.ok) {
    console.error("[ocr-bill] 升级识别失败，保留首轮结果:", strong.failure, strong.message);
    return { ok: true, data: withQualityWarning(primary.data, primary.issues, locale) };
  }

  if (strong.issues.length < primary.issues.length) {
    return { ok: true, data: withQualityWarning(strong.data, strong.issues, locale) };
  }
  return { ok: true, data: withQualityWarning(primary.data, primary.issues, locale) };
}
