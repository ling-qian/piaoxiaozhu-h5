/**
 * 票据记录：列表（含筛选/分页）、创建（含查重与票面自检）、详情、删除。
 *
 * 创建逻辑必须与旧后端一致，否则历史数据与新增数据的查重口径会分叉。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { InvoiceRecordRow, UserRow } from "../db/types";
import { badRequest, isUuid, notFound, paymentRequired } from "../lib/http";
import { findCreditOriginal, loadCreditDetail, loadRedDetail, normalizeRedAmount, refreshCreditExpectation } from "../lib/credit";
import { checkInvoice, deriveVerdict } from "../lib/invoice-check";
import { normalizeBatchLines } from "../lib/bill-lines";
import { rematchAfterInvoice } from "../lib/delivery-notes";
import { COST_INVOICE_OCR, consumePoints } from "../lib/points";
import { invoiceFingerprint } from "../lib/invoice-identity";
import { loadRecordLines, summarizeLineCheck } from "../lib/invoice-lines";
import { buildDedupeKey, detectInvoiceStatus, findDuplicateRecord } from "../lib/receipt-dedupe";
import { nowIso } from "../lib/time";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function toPayload(r: InvoiceRecordRow) {
  let detail: unknown = null;
  if (r.verify_detail) {
    try {
      detail = JSON.parse(r.verify_detail);
    } catch {
      // 数据被外部改动过时退化为 null，而不是抛 500
      detail = null;
    }
  }
  return {
    id: r.id,
    project_id: r.project_id,
    file_id: r.file_id,
    user_id: r.user_id,
    direction: r.direction,
    merchant_name: r.merchant_name,
    tax_no: r.tax_no,
    amount: r.amount === null ? null : Number(r.amount),
    tax_amount: r.tax_amount === null ? null : Number(r.tax_amount),
    invoice_date: r.invoice_date,
    invoice_code: r.invoice_code,
    invoice_no: r.invoice_no,
    category_code: r.category_code,
    category_l1: r.category_l1,
    category_l2: r.category_l2,
    confidence: r.confidence === null ? null : Number(r.confidence),
    raw_text: r.raw_text,
    reason: r.reason,
    // 账单明细的商品名，价格历史按它分组；单张小票为 null
    item_name: r.item_name,
    // 账单行的数量/单位/单价；老数据与单张小票为 null
    quantity: r.quantity === null ? null : Number(r.quantity),
    unit: r.unit,
    unit_price: r.unit_price === null ? null : Number(r.unit_price),
    is_manual_corrected: Boolean(r.is_manual_corrected),
    created_at: r.created_at,
    updated_at: r.updated_at,
    invoice_fingerprint: r.invoice_fingerprint,
    fingerprint_strength: r.fingerprint_strength,
    duplicate_of: r.duplicate_of,
    // 人工放行后仍保留 duplicate_of 供追溯，但不再算重复
    is_duplicate: Boolean(r.duplicate_of) && !r.duplicate_released_at,
    duplicate_released_at: r.duplicate_released_at ?? null,
    verify_status: r.verify_status,
    verify_detail: detail,
    verify_checked_at: r.verify_checked_at,
    // 旧数据加列时默认 1，所以这里兜底成 1 而不是 null
    line_no: r.line_no ?? 1,
    dedupe_key: r.dedupe_key ?? null,
    invoice_status: r.invoice_status ?? "normal",
    related_record_id: r.related_record_id ?? null,
    related_match: r.related_match ?? null,
    duplicate_match: r.duplicate_match ?? null,
    // 列表/详情 JOIN 出来的首次重复来源；单条查询没有时为空
    duplicate_project_name: r.duplicate_project_name ?? null,
    duplicate_created_at: r.duplicate_created_at ?? null,
    review_status: r.review_status ?? "pending",
    reviewed_at: r.reviewed_at ?? null,
    is_invoice: r.is_invoice ?? 1,
  };
}

router.get("/projects/:projectId/records", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const owned = await c.env.DB.prepare("SELECT id FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Project not found");

  const q = c.req.query();
  const where: string[] = ["project_id = ?"];
  const args: unknown[] = [projectId];

  if (q.direction) {
    where.push("direction = ?");
    args.push(q.direction);
  }
  if (q.category_code) {
    where.push("category_code = ?");
    args.push(q.category_code);
  }
  if (q.category_l1) {
    where.push("category_l1 = ?");
    args.push(q.category_l1);
  }
  // 日期范围：H5 的「按月筛选」靠它。用 >= / <= 字符串比较，
  // 因为 invoice_date 存的是定长 YYYY-MM-DD。
  if (q.start && /^\d{4}-\d{2}-\d{2}$/.test(q.start)) {
    where.push("invoice_date >= ?");
    args.push(q.start);
  }
  if (q.end && /^\d{4}-\d{2}-\d{2}$/.test(q.end)) {
    where.push("invoice_date <= ?");
    args.push(q.end);
  }
  if (q.keyword && q.keyword.trim()) {
    // 关键词同时匹配商户名与一级分类（与旧后端一致）
    where.push("(merchant_name LIKE ? OR category_l1 LIKE ?)");
    const kw = `%${q.keyword.trim()}%`;
    args.push(kw, kw);
  }

  const size = Math.min(Math.max(Number(q.size ?? DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const page = Math.max(Number(q.page ?? 1) || 1, 1);
  const offset = (page - 1) * size;

  const whereSql = `WHERE ${where.join(" AND ")}`;
  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM invoice_records ${whereSql}`
  )
    .bind(...args)
    .first<{ n: number }>();

  const { results } = await c.env.DB.prepare(
    `SELECT r.*, dp.name AS duplicate_project_name, d.created_at AS duplicate_created_at
     FROM (SELECT * FROM invoice_records ${whereSql}) r
     LEFT JOIN invoice_records d ON d.id = r.duplicate_of
     LEFT JOIN projects dp ON dp.id = d.project_id
     ORDER BY COALESCE(r.invoice_date, substr(r.created_at, 1, 10)) DESC, r.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...args, size, offset)
    .all<InvoiceRecordRow>();

  return c.json({
    items: (results ?? []).map(toPayload),
    total: Number(totalRow?.n ?? 0),
    page,
    size,
  });
});

router.post("/records", async (c) => {
  const u = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));

  const projectId = String(body?.project_id ?? "");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const owned = await c.env.DB.prepare("SELECT id FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Project not found");

  const direction = String(body?.direction ?? "");
  if (direction !== "out" && direction !== "income") {
    throw badRequest('direction 只能是 "out" 或 "income"');
  }

  const amount = body?.amount === null || body?.amount === undefined ? null : Number(body.amount);
  if (amount !== null && (!Number.isFinite(amount) || amount < -9_999_999_999.99 || amount > 9_999_999_999.99)) {
    throw badRequest("金额超出允许范围");
  }

  // 扣积分：只有带 raw_text（即经过 OCR）的记录才扣 1 分。
  // 手动录入/说一句记账不扣——它们没有消耗识别算力。
  // 扣费点在「确认入库」而不是「识别那一刻」：用户识别后觉得不对、放弃保存，
  // 不该被扣分。
  const fromOcr = Boolean(body?.raw_text);
  if (fromOcr) {
    const charged = await consumePoints(c.env.DB, u.id, COST_INVOICE_OCR, "consume_invoice_ocr", "票据识别", nowIso());
    if (!charged.ok) {
      throw paymentRequired(
        `积分不足：识别一张票据需 ${COST_INVOICE_OCR} 积分，当前 ${charged.balance}。可通过签到或购买套餐获取积分。`
      );
    }
  }

  const id = crypto.randomUUID();
  const ts = nowIso();
  const invoiceStatus = detectInvoiceStatus(body?.raw_text ?? null);
  // 红票统一存负数，报表求和自动抵扣；非红票保留用户输入
  const normalizedAmount =
    invoiceStatus === "red" ? normalizeRedAmount(amount, invoiceStatus) : amount;
  const normalizedTaxAmount =
    invoiceStatus === "red"
      ? normalizeRedAmount(
          body?.tax_amount === null || body?.tax_amount === undefined
            ? null
            : Number(body.tax_amount),
          invoiceStatus
        )
      : body?.tax_amount ?? null;
  const cents = normalizedAmount === null ? null : Math.round(normalizedAmount * 100);

  // 指纹：与旧后端同一算法，否则历史记录查重会失效
  const fp = await invoiceFingerprint({
    invoiceType: body?.invoice_type ?? null,
    invoiceCode: body?.invoice_code ?? null,
    invoiceNo: body?.invoice_no ?? null,
    sellerTaxNo: body?.tax_no ?? null,
    invoiceDate: body?.invoice_date ?? null,
    totalAmountCents: cents,
  });

  // 三字段业务键：号码 + 开票日期 + 价税合计；任一缺失为 null，回退旧指纹
  const dedupeKey = buildDedupeKey({
    invoiceNo: body?.invoice_no ?? null,
    invoiceDate: body?.invoice_date ?? null,
    amountCents: cents,
  });

  // 查重：同一用户内生效，因此跨项目/跨客户也能发现；红冲票不参与
  let duplicateOf: string | null = null;
  let duplicateMatch: string | null = null;
  let relatedRecordId: string | null = null;
  let relatedMatch: string | null = null;
  if (invoiceStatus === "red") {
    const original = await findDuplicateRecord(c.env.DB, u.id, {
      dedupeKey,
      fingerprint: fp?.[0] ?? null,
      excludeId: id,
    });
    if (original) {
      relatedRecordId = original.id;
      relatedMatch = "auto_key";
    } else {
      const hit = await findCreditOriginal(c.env.DB, u.id, {
        merchantName: body?.merchant_name ?? null,
        amount: normalizedAmount,
        invoiceDate: body?.invoice_date ?? null,
        excludeId: id,
      });
      relatedRecordId = hit?.id ?? null;
      relatedMatch = hit ? "auto_amount" : null;
    }
  } else {
    const dup = await findDuplicateRecord(c.env.DB, u.id, {
      dedupeKey,
      fingerprint: fp?.[0] ?? null,
      excludeId: id,
    });
    duplicateOf = dup?.id ?? null;
    duplicateMatch = dup?.match ?? null;
  }

  // 票面自检
  const checks = checkInvoice({
    invoiceCode: body?.invoice_code ?? null,
    invoiceNo: body?.invoice_no ?? null,
    sellerTaxNo: body?.tax_no ?? null,
    invoiceDate: body?.invoice_date ?? null,
    totalAmountCents: cents,
    taxAmountCents:
      normalizedTaxAmount === null ? null : Math.round(Number(normalizedTaxAmount) * 100),
  });
  const verdict = deriveVerdict(checks);

  await c.env.DB.prepare(
    `INSERT INTO invoice_records (
       id, project_id, file_id, user_id, direction, merchant_name, tax_no,
       amount, tax_amount, invoice_date, invoice_code, invoice_no,
       category_code, category_l1, category_l2, confidence, raw_text, reason,
       is_manual_corrected, created_at, updated_at,
       invoice_fingerprint, fingerprint_strength, duplicate_of,
       verify_status, verify_detail, verify_checked_at,
       dedupe_key, invoice_status, related_record_id, related_match,
       duplicate_match, dedupe_checked_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?,
               ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      projectId,
      body?.file_id && isUuid(String(body.file_id)) ? String(body.file_id) : null,
      u.id,
      direction,
      body?.merchant_name ?? null,
      body?.tax_no ?? null,
      normalizedAmount,
      normalizedTaxAmount,
      body?.invoice_date ?? null,
      body?.invoice_code ?? null,
      body?.invoice_no ?? null,
      body?.category_code ?? null,
      body?.category_l1 ?? null,
      body?.category_l2 ?? null,
      body?.confidence ?? null,
      body?.raw_text ?? null,
      body?.reason ?? null,
      ts,
      ts,
      fp?.[0] ?? null,
      fp?.[1] ?? null,
      duplicateOf,
      verdict,
      JSON.stringify({ checks }),
      ts,
      dedupeKey,
      invoiceStatus,
      relatedRecordId,
      relatedMatch,
      duplicateMatch,
      ts
    )
    .run();

  const created = await c.env.DB.prepare(
    `SELECT r.*, dp.name AS duplicate_project_name, d.created_at AS duplicate_created_at
     FROM invoice_records r
     LEFT JOIN invoice_records d ON d.id = r.duplicate_of
     LEFT JOIN projects dp ON dp.id = d.project_id
     WHERE r.id = ?`
  )
    .bind(id)
    .first<InvoiceRecordRow>();
  if (!created) throw notFound("Record not found");
  return c.json({ ...toPayload(created), action: "created" }, 201);
});

/**
 * 批量入账：一张供应商对账单拆出的 N 行一次写入。
 *
 * 与单条入账的三处差异，都是刻意的：
 *   1. 积分按整张账单扣一次，不按行扣——20 行只调了一次识别。
 *   2. 不生成弱指纹。现有算法要「税号 + 日期 + 金额」，同一张账单里
 *      两行金额相同会被误判成重复，宁可放弃跨批查重。
 *   3. 去重改按 (file_id, line_no)：重复提交同一张账单时只补缺失的行。
 */
router.post("/records/batch", async (c) => {
  const u = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));

  const projectId = String(body?.project_id ?? "");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const owned = await c.env.DB.prepare("SELECT id FROM projects WHERE id = ? AND user_id = ?")
    .bind(projectId, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Project not found");

  const direction = String(body?.direction ?? "");
  if (direction !== "out" && direction !== "income") {
    throw badRequest('direction 只能是 "out" 或 "income"');
  }

  const fileId = body?.file_id && isUuid(String(body.file_id)) ? String(body.file_id) : null;
  if (fileId) {
    const fileOwned = await c.env.DB.prepare("SELECT id FROM invoice_files WHERE id = ? AND user_id = ?")
      .bind(fileId, u.id)
      .first<{ id: string }>();
    if (!fileOwned) throw notFound("File not found");
  }

  const normalized = normalizeBatchLines(
    {
      merchantName: body?.merchant_name ?? null,
      invoiceDate: body?.invoice_date ?? null,
      taxNo: body?.tax_no ?? null,
    },
    body?.lines
  );

  if (normalized.lines.length === 0) {
    throw badRequest(
      normalized.failed > 0
        ? "所有明细行的金额都无法识别，请手动填写后再提交"
        : "没有可入账的明细行"
    );
  }

  // 已存在的行号：重复提交同一张账单时跳过，不重复扣钱也不重复记账
  const existingLineNos = new Set<number>();
  if (fileId) {
    const { results } = await c.env.DB.prepare(
      "SELECT line_no FROM invoice_records WHERE file_id = ? AND user_id = ?"
    )
      .bind(fileId, u.id)
      .all<{ line_no: number }>();
    for (const r of results ?? []) existingLineNos.add(Number(r.line_no ?? 1));
  }

  const fromOcr = Boolean(body?.raw_text);

  // 先剔掉已存在的行号，再决定要不要扣积分：
  // 整批都是重复时就返回 0 条，不该扣钱。
  const newLines = normalized.lines.filter((l) => !existingLineNos.has(l.lineNo));
  const duplicates = normalized.lines.length - newLines.length;

  if (newLines.length === 0) {
    return c.json({
      created: 0,
      duplicates,
      failed: normalized.failed,
      line_count: normalized.lines.length,
      ids: [],
    });
  }

  if (fromOcr) {
    const charged = await consumePoints(c.env.DB, u.id, COST_INVOICE_OCR, "consume_invoice_ocr", "账单识别", nowIso());
    if (!charged.ok) {
      throw paymentRequired(
        `积分不足：识别一张账单需 ${COST_INVOICE_OCR} 积分，当前 ${charged.balance}。可通过签到或购买套餐获取积分。`
      );
    }
  }

  const ts = nowIso();
  const ids: string[] = [];
  const statements: D1PreparedStatement[] = [];

  for (const line of newLines) {
    const id = crypto.randomUUID();
    ids.push(id);

    // 行上有发票号才做指纹；对账单通常没有，这一步留空
    const cents = Math.round(line.amount * 100);
    const fp = line.invoiceNo
      ? await invoiceFingerprint({
          invoiceType: null,
          invoiceCode: line.invoiceCode,
          invoiceNo: line.invoiceNo,
          sellerTaxNo: line.taxNo,
          invoiceDate: line.invoiceDate,
          totalAmountCents: cents,
        })
      : null;

    const checks = checkInvoice({
      invoiceCode: line.invoiceCode,
      invoiceNo: line.invoiceNo,
      sellerTaxNo: line.taxNo,
      invoiceDate: line.invoiceDate,
      totalAmountCents: cents,
      taxAmountCents: line.taxAmount === null ? null : Math.round(line.taxAmount * 100),
    });
    const verdict = deriveVerdict(checks);

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO invoice_records (
           id, project_id, file_id, user_id, direction, merchant_name, tax_no,
           amount, tax_amount, invoice_date, invoice_code, invoice_no,
           category_code, category_l1, category_l2, confidence, raw_text, reason,
           item_name, quantity, unit, unit_price,
           is_manual_corrected, created_at, updated_at,
           invoice_fingerprint, fingerprint_strength, duplicate_of,
           verify_status, verify_detail, verify_checked_at, line_no
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                   0, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
      ).bind(
        id,
        projectId,
        fileId,
        u.id,
        direction,
        line.merchantName,
        line.taxNo,
        line.amount,
        line.taxAmount,
        line.invoiceDate,
        line.invoiceCode,
        line.invoiceNo,
        line.categoryCode,
        line.categoryL1,
        line.categoryL2,
        line.confidence,
        // 原始文字只挂在第一行，避免 20 行各存一份同样的全文
        body?.raw_text && ids.length === 1 ? String(body.raw_text) : null,
        // reason 留给「异常原因」，对账单里原本塞的商品名改存到 item_name
        null,
        line.description,
        line.quantity,
        line.unit,
        line.unitPrice,
        ts,
        ts,
        fp?.[0] ?? null,
        fp?.[1] ?? null,
        verdict,
        JSON.stringify({ checks }),
        ts,
        line.lineNo
      )
    );
  }

  if (statements.length > 0) {
    await c.env.DB.batch(statements);
    // 新发票行入账后补跑一次勾稽；收入批次不参与送货匹配
    if (direction === "out") {
      await rematchAfterInvoice(c.env.DB, u.id, projectId);
    }
  }

  return c.json(
    {
      created: ids.length,
      duplicates,
      failed: normalized.failed,
      line_count: normalized.lines.length,
      ids,
    },
    201
  );
});

router.patch("/records/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const existing = await c.env.DB.prepare("SELECT * FROM invoice_records WHERE id = ? AND user_id = ?")
    .bind(id, u.id)
    .first<InvoiceRecordRow>();
  if (!existing) throw notFound("Record not found");

  const body = await c.req.json<any>().catch(() => ({}));

  // 红票金额先规范成负数，避免第一次 UPDATE 写入正数后再补一次。
  // 用户显式改金额时也必须走这里，否则 PATCH 会把 -100 改回 +100。
  const previewStatus = detectInvoiceStatus(
    body?.raw_text !== undefined ? body.raw_text : existing.raw_text
  );
  if (previewStatus === "red") {
    const rawAmount = body?.amount !== undefined ? body.amount : existing.amount;
    if (rawAmount !== null && rawAmount !== undefined && Number(rawAmount) > 0) {
      body.amount = -Math.abs(Number(rawAmount));
    }
    const rawTax = body?.tax_amount !== undefined ? body.tax_amount : existing.tax_amount;
    if (rawTax !== null && rawTax !== undefined && Number(rawTax) > 0) {
      body.tax_amount = -Math.abs(Number(rawTax));
    }
  }

  const fields: Array<[string, unknown]> = [
    ["direction", body?.direction],
    ["merchant_name", body?.merchant_name],
    ["tax_no", body?.tax_no],
    ["amount", body?.amount],
    ["tax_amount", body?.tax_amount],
    ["invoice_date", body?.invoice_date],
    ["invoice_code", body?.invoice_code],
    ["invoice_no", body?.invoice_no],
    ["category_code", body?.category_code],
    ["category_l1", body?.category_l1],
    ["category_l2", body?.category_l2],
    ["confidence", body?.confidence],
    ["raw_text", body?.raw_text],
    ["reason", body?.reason],
    ["item_name", body?.item_name],
    ["quantity", body?.quantity],
    ["unit", body?.unit],
    ["unit_price", body?.unit_price],
  ];

  const sets: string[] = [];
  const args: unknown[] = [];
  for (const [col, val] of fields) {
    if (val === undefined) continue;
    if (val === null) {
      sets.push(`${col} = NULL`);
      continue;
    }
    sets.push(`${col} = ?`);
    args.push(val);
  }

  if (sets.length === 0) throw badRequest("没有要更新的字段");

  sets.push("is_manual_corrected = 1");
  // 用户改过字段就不再留在复核队列；「不是重复」也通过这里确认
  sets.push("review_status = 'confirmed'");
  sets.push("reviewed_at = ?");
  sets.push("updated_at = ?");
  const reviewedAt = nowIso();
  args.push(reviewedAt, reviewedAt);

  await c.env.DB.prepare(`UPDATE invoice_records SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...args, id)
    .run();

  // 任何修改后都重算：字段之间存在联动（金额→指纹/查重键，raw_text→红冲状态），
  // 只在 amount/invoice_no 变化时重算会留下「改了日期但查重没更新」的漏洞。
  const mergedInvoiceCode = body?.invoice_code !== undefined ? body.invoice_code : existing.invoice_code;
  const mergedInvoiceNo = body?.invoice_no !== undefined ? body.invoice_no : existing.invoice_no;
  const mergedTaxNo = body?.tax_no !== undefined ? body.tax_no : existing.tax_no;
  const mergedInvoiceDate = body?.invoice_date !== undefined ? body.invoice_date : existing.invoice_date;
  const mergedAmount = body?.amount !== undefined
    ? (body.amount === null ? null : Number(body.amount))
    : existing.amount;
  const mergedRawText = body?.raw_text !== undefined ? body.raw_text : existing.raw_text;
  const cents = mergedAmount === null || mergedAmount === undefined
    ? null
    : Math.round(Number(mergedAmount) * 100);

  const fp = await invoiceFingerprint({
    invoiceType: null,
    invoiceCode: mergedInvoiceCode,
    invoiceNo: mergedInvoiceNo,
    sellerTaxNo: mergedTaxNo,
    invoiceDate: mergedInvoiceDate,
    totalAmountCents: cents,
  });
  const dedupeKey = buildDedupeKey({
    invoiceNo: mergedInvoiceNo,
    invoiceDate: mergedInvoiceDate,
    amountCents: cents,
  });
  const invoiceStatus = detectInvoiceStatus(mergedRawText);

  // 人工放行绑定的是当时的「票号 + 日期 + 金额」；身份变了就要重新判断，
  // 否则改完票号仍会被旧的放行记录挡掉。
  if (
    existing.duplicate_released_at &&
    (dedupeKey !== (existing.dedupe_key ?? null) ||
      invoiceStatus !== (existing.invoice_status ?? "normal"))
  ) {
    await c.env.DB.prepare(
      "UPDATE invoice_records SET duplicate_released_at = NULL WHERE id = ? AND user_id = ?"
    )
      .bind(id, u.id)
      .run();
  }

  let duplicateOf: string | null = null;
  let duplicateMatch: string | null = null;
  let relatedRecordId: string | null = null;
  let relatedMatch: string | null = null;
  const dup = await findDuplicateRecord(c.env.DB, u.id, {
    dedupeKey,
    fingerprint: fp?.[0] ?? null,
    excludeId: id,
  });
  if (invoiceStatus === "red") {
    // 人工关联优先：改金额/商户不应把用户选过的原票冲掉
    if (existing.related_record_id && existing.related_match === "manual") {
      relatedRecordId = existing.related_record_id;
      relatedMatch = "manual";
    } else if (dup) {
      relatedRecordId = dup.id;
      relatedMatch = "auto_key";
    } else {
      const hit = await findCreditOriginal(c.env.DB, u.id, {
        merchantName: body?.merchant_name !== undefined ? body.merchant_name : existing.merchant_name,
        amount: mergedAmount,
        invoiceDate: mergedInvoiceDate,
        excludeId: id,
      });
      relatedRecordId = hit?.id ?? null;
      relatedMatch = hit ? "auto_amount" : null;
    }
  } else {
    duplicateOf = dup?.id ?? null;
    duplicateMatch = dup?.match ?? null;
  }

  await c.env.DB.prepare(
    `UPDATE invoice_records
     SET invoice_fingerprint = ?, fingerprint_strength = ?, dedupe_key = ?,
         invoice_status = ?, related_record_id = ?, related_match = ?,
         duplicate_of = ?, duplicate_match = ?, dedupe_checked_at = ?
     WHERE id = ?`
  )
    .bind(
      fp?.[0] ?? null,
      fp?.[1] ?? null,
      dedupeKey,
      invoiceStatus,
      relatedRecordId,
      relatedMatch,
      duplicateOf,
      duplicateMatch,
      nowIso(),
      id
    )
    .run();

  // 关联变化会影响原票的待收提醒
  if (relatedRecordId) await refreshCreditExpectation(c.env.DB, u.id, relatedRecordId);
  if (existing.related_record_id && existing.related_record_id !== relatedRecordId) {
    await refreshCreditExpectation(c.env.DB, u.id, existing.related_record_id);
  }

  const fresh = await c.env.DB.prepare(
    `SELECT r.*, dp.name AS duplicate_project_name, d.created_at AS duplicate_created_at
     FROM invoice_records r
     LEFT JOIN invoice_records d ON d.id = r.duplicate_of
     LEFT JOIN projects dp ON dp.id = d.project_id
     WHERE r.id = ?`
  )
    .bind(id)
    .first<InvoiceRecordRow>();
  if (!fresh) throw notFound("Record not found");
  return c.json(toPayload(fresh));
})

/**
 * 人工放行：确认「不是重复」，保留两条记录。
 *
 * 只写 duplicate_released_at，不改 duplicate_of/金额/复核状态：
 * 放行的是查重结论，不是把票据整张确认掉，其他异常仍应留在复核队列里。
 */
router.post("/records/:id/duplicate-release", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const row = await c.env.DB.prepare(
    "SELECT id, duplicate_of FROM invoice_records WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<{ id: string; duplicate_of: string | null }>();
  if (!row) throw notFound("Record not found");
  if (!row.duplicate_of) throw badRequest("当前记录没有重复标记");

  const ts = nowIso();
  await c.env.DB.prepare(
    "UPDATE invoice_records SET duplicate_released_at = ?, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(ts, ts, id, u.id)
    .run();
  return c.json({ ok: true, duplicate_released_at: ts });
});

/** 撤销放行：恢复重复提示与异常检测 */
router.delete("/records/:id/duplicate-release", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const row = await c.env.DB.prepare(
    "SELECT id FROM invoice_records WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<{ id: string }>();
  if (!row) throw notFound("Record not found");

  await c.env.DB.prepare(
    "UPDATE invoice_records SET duplicate_released_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(nowIso(), id, u.id)
    .run();
  return c.json({ ok: true });
});

router.get("/records/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");
  const row = await c.env.DB.prepare(
    `SELECT r.*, dp.name AS duplicate_project_name, d.created_at AS duplicate_created_at
     FROM invoice_records r
     LEFT JOIN invoice_records d ON d.id = r.duplicate_of
     LEFT JOIN projects dp ON dp.id = d.project_id
     WHERE r.id = ? AND r.user_id = ?`
  )
    .bind(id, u.id)
    .first<InvoiceRecordRow>();
  if (!row) throw notFound("Record not found");

  const lines = await loadRecordLines(c.env.DB, id, u.id);
  const [red, credit] = await Promise.all([
    loadRedDetail(c.env.DB, u.id, row),
    loadCreditDetail(c.env.DB, u.id, id),
  ]);
  return c.json({
    ...toPayload(row),
    lines,
    line_check: summarizeLineCheck(lines, row.amount === null ? null : Number(row.amount)),
    red,
    credit,
  });
});

router.delete("/records/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");
  const row = await c.env.DB.prepare("SELECT id FROM invoice_records WHERE id = ? AND user_id = ?")
    .bind(id, u.id)
    .first<{ id: string }>();
  if (!row) throw notFound("Record not found");
  await c.env.DB.prepare("DELETE FROM invoice_records WHERE id = ? AND user_id = ?")
    .bind(id, u.id)
    .run();
  return c.body(null, 204);
});

export default router;
