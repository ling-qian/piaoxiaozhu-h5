"use server";

/**
 * 票据记录相关数据操作（已从 Prisma 改为调 Cloudflare Worker 后端）。
 *
 * ## 最重要的一处变化：OCR
 *
 * 原来 H5 在浏览器里跑 Tesseract（WASM），小程序在服务端跑 PaddleOCR。
 * **同一张票在两端可能识别出不同的金额** —— 这是「两端不一致」最严重的一处。
 *
 * 现在 H5 也走后端的 `/api/ocr/recognize`（PaddleOCR），两端用同一套引擎、
 * 同一套字段提取规则。代价是识别要多一次网络往返（约 1–2 秒），
 * 换来的是数字一致 + 手机上不再卡（Tesseract 在低端机上要 5–20 秒）。
 *
 * ## 字段差异
 *
 * 后端的记录表比 H5 原来的窄（没有不含税金额/税率/校验码/购买方/明细/图片）。
 * 这些字段**没有任何页面读取**（已核实），因此不再返回，
 * 但保留为 undefined 以免客户端类型报错。
 */

import { revalidatePath } from "next/cache";

import { ApiError, apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";
import { extractFields } from "@/lib/extract-fields";
import { PAGE_SIZE } from "@/lib/constants";

/** 发票明细行（只读） */
export interface RecordLineView {
  id: string;
  line_no: number;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number;
  tax_amount: number | null;
  line_type: string;
  confidence: number | null;
}

export interface LineCheckView {
  sum: number;
  total: number | null;
  ok: boolean;
  diff: number | null;
}

export interface RedDetailView {
  related_record_id: string;
  related_match: string | null;
  related_project_id: string | null;
  related_merchant_name: string | null;
  related_invoice_date: string | null;
  related_amount: number | null;
}

export interface CreditDetailView {
  expectation_id: string;
  expected_amount: number | null;
  expected_date: string | null;
  status: string;
  note: string | null;
  received_amount: number;
  linked: Array<{ id: string; amount: number | null; invoice_date: string | null; created_at: string }>;
}

/** 后端记录对象（/api/records 与 /api/projects/:id/records 返回的形状） */
interface RecordPayload {
  id: string;
  project_id: string;
  file_id: string | null;
  user_id: string;
  direction: string;
  merchant_name: string | null;
  tax_no: string | null;
  amount: number | null;
  tax_amount: number | null;
  invoice_date: string | null;
  invoice_code: string | null;
  invoice_no: string | null;
  category_code: string | null;
  category_l1: string | null;
  category_l2: string | null;
  confidence: number | null;
  raw_text: string | null;
  reason: string | null;
  is_manual_corrected: boolean;
  created_at: string;
  updated_at: string;
  invoice_fingerprint: string | null;
  fingerprint_strength: string | null;
  duplicate_of: string | null;
  is_duplicate: boolean;
  duplicate_released_at?: string | null;
  verify_status: string | null;
  verify_detail: unknown;
  verify_checked_at: string | null;
  dedupe_key: string | null;
  invoice_status: string | null;
  related_record_id: string | null;
  related_match?: string | null;
  duplicate_match: string | null;
  duplicate_project_name: string | null;
  duplicate_created_at: string | null;
  /** 仅详情接口返回 */
  lines?: RecordLineView[];
  line_check?: LineCheckView;
  red?: RedDetailView | null;
  credit?: CreditDetailView | null;
}

/** 序列化成页面用的 camelCase 形状（旧 serializeRecord 的兼容版） */
/**
 * 序列化成页面用的 camelCase 形状。
 *
 * 空值兜底成 "" / 0：页面类型声明的是非空（旧 Prisma 总是返回值），
 * 而后端这些列可为空（小票没有税号是常态）。
 * 在边界处统一兜底，比让每个页面都写 `?? ""` 更不容易漏。
 */
function serializeRecord(r: RecordPayload) {
  return {
    id: r.id,
    projectId: r.project_id,
    fileId: r.file_id,
    userId: r.user_id,
    direction: r.direction,
    merchantName: r.merchant_name ?? "",
    amount: r.amount === null ? 0 : Number(r.amount),
    taxAmount: r.tax_amount === null ? null : Number(r.tax_amount),
    invoiceDate: r.invoice_date ?? "",
    invoiceNo: r.invoice_no,
    invoiceCode: r.invoice_code,
    taxNo: r.tax_no,
    sellerTaxNo: r.tax_no ?? "",
    categoryCode: r.category_code ?? "",
    categoryL1: r.category_l1 ?? "",
    categoryL2: r.category_l2 ?? "",
    confidence: r.confidence === null ? 0 : Number(r.confidence),
    reason: r.reason,
    isManualCorrected: r.is_manual_corrected,
    rawText: r.raw_text,
    isDuplicate: r.is_duplicate,
    duplicateRecordId: r.duplicate_of,
    duplicateReleasedAt: r.duplicate_released_at ?? null,
    verifyStatus: r.verify_status,
    verifyDetail: r.verify_detail,
    dedupeKey: r.dedupe_key,
    invoiceStatus: r.invoice_status ?? "normal",
    relatedRecordId: r.related_record_id,
    relatedMatch: r.related_match ?? null,
    duplicateMatch: r.duplicate_match,
    duplicateProjectName: r.duplicate_project_name,
    duplicateCreatedAt: r.duplicate_created_at,
    lines: r.lines ?? [],
    lineCheck: r.line_check ?? null,
    red: r.red ?? null,
    credit: r.credit ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    // 后端记录表没有这些字段；页面不读，占位以保持形状兼容
    // 用 null 而不是 undefined：页面类型是 `number | null`，
    // 传 undefined 在严格模式下会被判为类型不兼容。
    amountWithoutTax: null,
    taxRate: null,
    invoiceType: null,
    checkCode: null,
    buyerName: null,
    buyerTaxNo: null,
    items: null,
    imageUrl: null,
  };
}

/** 与后端 OCR 接口的上限保持一致。server action 是公开入口，不能只靠页面上的校验 */
const MAX_OCR_BYTES = 15 * 1024 * 1024;

/** 调后端 OCR（PaddleOCR），与小程序同一套引擎 */
async function recognizeWithWorker(imageFile: File) {
  if (imageFile.size > MAX_OCR_BYTES) {
    throw new Error("图片超过 15MB，请压缩后再上传");
  }
  const bytes = await imageFile.arrayBuffer();
  if (bytes.byteLength === 0) throw new Error("图片内容为空");
  return apiFetch<{
    merchant_name: string | null;
    amount: number | null;
    tax_amount: number | null;
    invoice_date: string | null;
    invoice_code: string | null;
    invoice_no: string | null;
    tax_no: string | null;
    category_code: string | null;
    category_l1: string | null;
    category_l2: string | null;
    confidence: number | null;
    raw_text: string | null;
    is_invoice: boolean;
    invoice_warning: string | null;
    line_check: unknown;
  }>("/api/ocr/recognize", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    raw: bytes,
  } as any);
}

interface VisionFields {
  merchantName?: string | null;
  totalAmount?: number | null;
  taxAmount?: number | null;
  /** 旧视觉模型的字段：后端记录表没有对应列，这里只接收不落库 */
  amountWithoutTax?: number | null;
  taxRate?: number | null;
  invoiceDate?: string | null;
  invoiceType?: string | null;
  invoiceNo?: string | null;
  invoiceCode?: string | null;
  sellerTaxNo?: string | null;
  checkCode?: string | null;
  buyerName?: string | null;
  buyerTaxNo?: string | null;
  items?: Array<Record<string, unknown>> | null;
}

/** 网页上传的收票回执：创建/更新失败都不阻断识别，只留日志 */
async function finishUploadReceipt(
  id: string,
  patch: {
    status: "recognized" | "failed" | "needs_review" | "skipped";
    file_id?: string | null;
    record_id?: string | null;
    error_code?: string | null;
  }
) {
  try {
    await apiFetch(`/api/receipts/${id}`, { method: "PATCH", body: patch });
  } catch (e) {
    console.warn("[upload] 回执更新失败:", e);
  }
}

export async function createRecordFromOcr(
  projectId: string,
  rawText: string,
  imageFile: File | null,
  visionFields?: VisionFields
) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  // 项目归属由后端校验（404 即不存在或不属于本人）
  const project = await apiFetch<{ id: string; name: string }>(`/api/projects/${projectId}`).catch(() => null);
  if (!project) throw new Error("项目不存在");

  // 原图在识别成功后才登记：识别失败就不留下一个没有票据记录的空文件。
  // 登记失败也不阻断入账——代价是这条记录会被「待补票据」列为缺票。
  let fileId: string | null = null;

  // 网页上传也留回执：OCR 失败/积分不足时，项目页能看到「收到过但没读出来」
  let receiptId: string | null = null;
  if (imageFile) {
    try {
      const receipt = await apiFetch<{ id: string }>("/api/receipts", {
        method: "POST",
        body: {
          project_id: projectId,
          original_name: imageFile.name,
          content_kind:
            imageFile.type === "application/pdf" || /\.pdf$/i.test(imageFile.name) ? "pdf" : "image",
        },
      });
      receiptId = receipt.id;
    } catch (e) {
      console.warn("[upload] 回执创建失败，不影响识别:", e);
    }
  }

  try {
  // 优先级：外部视觉模型字段 > 后端 OCR > 本地正则兜底
  let fields: {
    merchantName: string | null;
    totalAmount: number | null;
    taxAmount: number | null;
    invoiceDate: string | null;
    invoiceType: string | null;
    invoiceNo: string | null;
    invoiceCode: string | null;
    sellerTaxNo: string | null;
    categoryCode: string | null;
    categoryL1: string | null;
    categoryL2: string | null;
    confidence: number | null;
    rawText: string;
    isInvoice: boolean;
    invoiceWarning: string | null;
  };

  if (imageFile) {
    const ocr = await recognizeWithWorker(imageFile);
    fields = {
      merchantName: ocr.merchant_name,
      totalAmount: ocr.amount,
      taxAmount: ocr.tax_amount,
      invoiceDate: ocr.invoice_date,
      invoiceType: null,
      invoiceNo: ocr.invoice_no,
      invoiceCode: ocr.invoice_code,
      sellerTaxNo: ocr.tax_no,
      categoryCode: ocr.category_code,
      categoryL1: ocr.category_l1,
      categoryL2: ocr.category_l2,
      confidence: ocr.confidence,
      rawText: ocr.raw_text ?? rawText,
      isInvoice: ocr.is_invoice,
      invoiceWarning: ocr.invoice_warning,
    };

    // 识别成功后再登记原图：以前只把字节发给 OCR，账号里没有这张票的原件，
    // 没有发票号的小票会被「待补票据」误判成缺票。
    try {
      fileId = await registerSourceFile(projectId, imageFile);
    } catch (e) {
      console.warn("[upload] 原图登记失败，记录将按缺票处理:", e);
    }
  } else {
    // 没有图片时只能吃传进来的文本，用本地正则兜底
    const extracted = extractFields(rawText);
    fields = {
      merchantName: extracted.merchantName,
      totalAmount: extracted.totalAmount,
      taxAmount: extracted.taxAmount,
      invoiceDate: extracted.invoiceDate,
      invoiceType: extracted.invoiceType,
      // 本地正则没有置信度概念，填 null 表示「未知」而不是 0（0 会被当成完全不可信）
      confidence: null,
      invoiceNo: extracted.invoiceNo,
      invoiceCode: extracted.invoiceCode,
      sellerTaxNo: extracted.sellerTaxNo,
      categoryCode: null,
      categoryL1: null,
      categoryL2: null,
      rawText,
      isInvoice: true,
      invoiceWarning: null,
    };
  }

  // 外部视觉模型的字段仍然优先（兼容原有调用方）
  const final = {
    merchant_name: visionFields?.merchantName || fields.merchantName || null,
    amount: visionFields?.totalAmount ?? fields.totalAmount ?? null,
    tax_amount: visionFields?.taxAmount ?? fields.taxAmount ?? null,
    invoice_date: visionFields?.invoiceDate || fields.invoiceDate || null,
    invoice_code: visionFields?.invoiceCode || fields.invoiceCode || null,
    invoice_no: visionFields?.invoiceNo || fields.invoiceNo || null,
    tax_no: visionFields?.sellerTaxNo || fields.sellerTaxNo || null,
    category_code: fields.categoryCode,
    category_l1: fields.categoryL1,
    category_l2: fields.categoryL2,
    confidence: fields.confidence,
    raw_text: fields.rawText,
  };

    const created = await apiFetch<RecordPayload>("/api/records", {
      method: "POST",
      // file_id 让票据记录指向原件；没有它，这张票在「待补票据」里永远算缺票
      body: { project_id: projectId, direction: "out", file_id: fileId, ...final },
    });
    if (receiptId) {
      await finishUploadReceipt(receiptId, {
        status: "recognized",
        file_id: fileId,
        record_id: created.id,
      });
    }
    revalidatePath(`/project/${projectId}`);
    revalidatePath(`/report/${projectId}`);
    return serializeRecord(created);
  } catch (e) {
    if (receiptId) {
      await finishUploadReceipt(receiptId, {
        status: "failed",
        error_code: "upload_failed",
      });
    }
    if (e instanceof ApiError && e.status === 402) throw new Error(e.message);
    throw e;
  }
}

/**
 * 识别并入库，把失败原因当成返回值传出去。
 *
 * Server Action 在生产环境抛错时，Next 会把消息换成一句通用的
 * 「An error occurred in the Server Components render」，真实的
 * 「识别服务商返回 429」被吞掉，页面只能显示一句看不懂的话。
 * 返回值不经过这层替换，调用方拿到什么就显示什么。
 */
export async function createRecordFromOcrSafe(
  projectId: string,
  rawText: string,
  imageFile: File | null,
): Promise<{ ok: true; record: Awaited<ReturnType<typeof createRecordFromOcr>> } | { ok: false; error: string }> {
  try {
    const record = await createRecordFromOcr(projectId, rawText, imageFile);
    return { ok: true, record };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : "识别失败" };
  }
}

export async function createManualRecord(
  projectId: string,
  data: {
    direction: string;
    merchantName: string;
    amount: number;
    taxAmount?: number;
    invoiceDate?: string;
    categoryCode: string;
    categoryL1: string;
    categoryL2?: string;
  }
) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const created = await apiFetch<RecordPayload>("/api/records", {
    method: "POST",
    body: {
      project_id: projectId,
      direction: data.direction,
      merchant_name: data.merchantName,
      amount: data.amount,
      tax_amount: data.taxAmount ?? null,
      invoice_date: data.invoiceDate ?? null,
      category_code: data.categoryCode,
      category_l1: data.categoryL1,
      category_l2: data.categoryL2 ?? null,
      reason: "手动录入",
      confidence: 1.0,
    },
  });

  revalidatePath(`/project/${projectId}`);
  revalidatePath(`/report/${projectId}`);
  return serializeRecord(created);
}

/**
 * 分页取记录。
 *
 * cursor 语义从「最后一条的 id」改成「页码」——后端是 page/size 分页。
 * 旧调用方传的是 id，这里做一次兼容判断：能解析成数字就当页码，
 * 否则视为第一页（宁可少一页，也不要因为格式变化抛错）。
 */
export async function getRecords(
  projectId: string,
  cursor?: string,
  month?: string,
  category?: string
) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
  const params = new URLSearchParams({ page: String(page), size: String(PAGE_SIZE) });

  if (month && /^\d{4}-\d{2}$/.test(month)) {
    params.set("start", `${month}-01`);
    params.set("end", `${month}-31`);
  }
  if (category) params.set("category_code", category);

  const data = await apiFetch<{
    items: RecordPayload[];
    total: number;
    page: number;
    size: number;
  }>(`/api/projects/${projectId}/records?${params.toString()}`);

  const items = data.items ?? [];
  const hasMore = page * (data.size ?? PAGE_SIZE) < (data.total ?? 0);

  return {
    items: items.map(serializeRecord),
    nextCursor: hasMore ? String(page + 1) : null,
    hasMore,
  };
}

export async function getRecord(id: string) {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const record = await apiFetch<RecordPayload>(`/api/records/${id}`);
    return serializeRecord(record);
  } catch {
    return null;
  }
}

export async function updateRecord(
  id: string,
  data: {
    merchantName?: string;
    amount?: number;
    taxAmount?: number;
    invoiceDate?: string;
    categoryCode?: string;
    categoryL1?: string;
    categoryL2?: string;
    direction?: string;
  }
) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const body: Record<string, unknown> = {};
  if (data.merchantName !== undefined) body.merchant_name = data.merchantName;
  if (data.amount !== undefined) body.amount = data.amount;
  if (data.taxAmount !== undefined) body.tax_amount = data.taxAmount;
  if (data.invoiceDate !== undefined) body.invoice_date = data.invoiceDate;
  if (data.categoryCode !== undefined) body.category_code = data.categoryCode;
  if (data.categoryL1 !== undefined) body.category_l1 = data.categoryL1;
  if (data.categoryL2 !== undefined) body.category_l2 = data.categoryL2;
  if (data.direction !== undefined) body.direction = data.direction;

  const updated = await apiFetch<RecordPayload>(`/api/records/${id}`, { method: "PATCH", body });
  revalidatePath(`/project/${updated.project_id}`);
  revalidatePath(`/report/${updated.project_id}`);
  return serializeRecord(updated);
}

/**
 * 人工放行「不是重复」。
 *
 * 只改查重结论，不删记录、不改金额；项目页/账目体检/交付包会同步不再报这条重复。
 * 失败返回 false，由页面提示。
 */
export async function releaseDuplicate(
  recordId: string,
  projectId?: string
): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/records/${recordId}/duplicate-release`, { method: "POST" });
    if (projectId) revalidatePath(`/project/${projectId}`);
    return true;
  } catch {
    return false;
  }
}

/** 撤销放行，恢复重复提示 */
export async function undoDuplicateRelease(
  recordId: string,
  projectId?: string
): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/records/${recordId}/duplicate-release`, { method: "DELETE" });
    if (projectId) revalidatePath(`/project/${projectId}`);
    return true;
  } catch {
    return false;
  }
}

export async function deleteRecord(id: string) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const existing = await apiFetch<RecordPayload>(`/api/records/${id}`).catch(() => null);
  if (!existing) throw new Error("记录不存在");

  await apiFetch(`/api/records/${id}`, { method: "DELETE" });
  revalidatePath(`/project/${existing.project_id}`);
  revalidatePath(`/report/${existing.project_id}`);
}

export async function addManualIncome(projectId: string, month: string, amount: number) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const created = await apiFetch<RecordPayload>(`/api/projects/${projectId}/manual-income`, {
    method: "POST",
    body: { month, amount },
  });

  revalidatePath(`/project/${projectId}`);
  revalidatePath(`/report/${projectId}`);
  return serializeRecord(created);
}

/** 与账单识别接口一致的上限 */
const MAX_BILL_BYTES = 15 * 1024 * 1024;

/** 后端识别出的一行明细（snake_case 转成页面用的 camelCase） */
export interface BillLine {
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

export interface BillRecognition {
  /** 对账单原图登记后拿到的文件 id；登记失败时为 null */
  fileId: string | null;
  supplierName: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  totalAmount: number | null;
  taxAmount: number | null;
  isBill: boolean;
  warning: string | null;
  rawText: string | null;
  lines: BillLine[];
}

/**
 * 登记票据/账单原图，拿到 file_id。
 *
 * 批量入账靠 file_id 判断「这一批行属于同一张账单」，重复提交时才按行号补缺；
 * 单张小票靠它证明原件已经收下，「待补票据」才不会把刚传的票再算一遍缺票。
 *
 * 走的是客户端直传那套接口，但 PUT 在服务端发起：服务端到对象存储没有
 * 浏览器 CORS 限制，H5 端不需要为一处上传单独配置跨域。
 */
async function registerSourceFile(
  projectId: string,
  file: File,
  bytes?: ArrayBuffer
): Promise<string> {
  const contentType = file.type || "application/octet-stream";
  const filename = file.name || "statement.jpg";
  const data = bytes ?? (await file.arrayBuffer());

  // 带上 size 会把 content-length 签进 URL，COS 只接受同样大小的上传。
  // 服务端 PUT 的字节数与这里报的大小一致，签名才对得上。
  const qs = new URLSearchParams({
    project_id: projectId,
    filename,
    content_type: contentType,
    size: String(data.byteLength),
  });
  const signed = await apiFetch<{ file_id: string; file_key: string; upload_url: string }>(
    `/api/files/upload-url?${qs.toString()}`
  );

  const put = await fetch(signed.upload_url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: data,
  });
  if (!put.ok) throw new Error(`图片上传失败（${put.status}）`);

  await apiFetch("/api/files/register", {
    method: "POST",
    body: {
      project_id: projectId,
      file_id: signed.file_id,
      file_key: signed.file_key,
      filename,
      content_type: contentType,
    },
  });
  return signed.file_id;
}

/**
 * 识别一张供应商对账单，返回可复核的明细行。
 *
 * 先识别、后登记原图：识别失败就不留下一个空的文件记录。
 * 登记失败也不阻断——没有 file_id 照样能入账，代价是重新提交时无法按行去重。
 */
export async function recognizeBill(projectId: string, imageFile: File): Promise<BillRecognition> {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");
  if (imageFile.size > MAX_BILL_BYTES) throw new Error("图片超过 15MB，请压缩后再上传");

  const bytes = await imageFile.arrayBuffer();
  if (bytes.byteLength === 0) throw new Error("图片内容为空");

  const ocr = await apiFetch<{
    supplier_name: string | null;
    period_start: string | null;
    period_end: string | null;
    currency: string | null;
    total_amount: number | null;
    tax_amount: number | null;
    is_bill: boolean;
    warning: string | null;
    raw_text: string | null;
    lines: Array<{
      description: string | null;
      amount: number;
      quantity: number | null;
      unit: string | null;
      unit_price: number | null;
      tax_amount: number | null;
      date: string | null;
      category_code: string | null;
      category_l1: string | null;
      category_l2: string | null;
      confidence: number | null;
    }>;
  }>("/api/ocr/recognize-bill", {
    method: "POST",
    raw: bytes,
    contentType: "application/octet-stream",
  });

  const fileId = await registerSourceFile(projectId, imageFile, bytes).catch((e) => {
    console.warn("[bill] 原图登记失败，本次不关联文件:", e);
    return null;
  });

  return {
    fileId,
    supplierName: ocr.supplier_name,
    periodStart: ocr.period_start,
    periodEnd: ocr.period_end,
    totalAmount: ocr.total_amount === null ? null : Number(ocr.total_amount),
    taxAmount: ocr.tax_amount === null ? null : Number(ocr.tax_amount),
    isBill: Boolean(ocr.is_bill),
    warning: ocr.warning,
    rawText: ocr.raw_text,
    lines: (ocr.lines ?? []).map((l) => ({
      description: l.description,
      amount: Number(l.amount),
      quantity: l.quantity === null ? null : Number(l.quantity),
      unit: l.unit,
      unitPrice: l.unit_price === null ? null : Number(l.unit_price),
      taxAmount: l.tax_amount === null ? null : Number(l.tax_amount),
      date: l.date,
      categoryCode: l.category_code,
      categoryL1: l.category_l1,
      categoryL2: l.category_l2,
      confidence: l.confidence === null ? null : Number(l.confidence),
    })),
  };
}

export interface BillCommitLine {
  description: string | null;
  amount: number;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  taxAmount: number | null;
  invoiceDate: string | null;
  categoryCode: string | null;
  categoryL1: string | null;
  categoryL2: string | null;
  confidence: number | null;
}

export interface BillCommitInput {
  fileId: string | null;
  direction: "out" | "income";
  merchantName: string | null;
  invoiceDate: string | null;
  rawText: string | null;
  lines: BillCommitLine[];
}

/**
 * 整批入账：复核过的明细行一次写入。
 *
 * 与单条入账的空值口径一致（没有的值一律传 null），
 * 让后端的「金额缺失」判断只依赖金额本身，而不是字段有没有出现。
 */
export async function createRecordsFromBill(projectId: string, input: BillCommitInput) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  const result = await apiFetch<{
    created: number;
    duplicates: number;
    failed: number;
    line_count: number;
    ids: string[];
  }>("/api/records/batch", {
    method: "POST",
    body: {
      project_id: projectId,
      file_id: input.fileId,
      direction: input.direction,
      merchant_name: input.merchantName,
      invoice_date: input.invoiceDate,
      tax_no: null,
      raw_text: input.rawText,
      lines: input.lines.map((l) => ({
        description: l.description,
        amount: l.amount,
        quantity: l.quantity,
        unit: l.unit,
        unit_price: l.unitPrice,
        tax_amount: l.taxAmount,
        invoice_date: l.invoiceDate,
        category_code: l.categoryCode,
        category_l1: l.categoryL1,
        category_l2: l.categoryL2,
        confidence: l.confidence,
      })),
    },
  });

  revalidatePath(`/project/${projectId}`);
  revalidatePath(`/report/${projectId}`);
  return result;
}

export async function getRecordsForReport(projectId: string) {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");

  // 报表要全量：按接口返回的 total 翻页拉完再聚合。
  //
  // 上限 100 页只作为死循环保险，正常情况下永远达不到：翻页条件看的是
  // total，不是固定页码。之前的 20 页硬上限会让超过 2000 条的项目在报表
  // 和 CSV 导出里无声少数据，是「看起来对、其实缺尾」的那类错误。
  const PAGE_SIZE = 100;
  const MAX_PAGES = 100;
  const all: RecordPayload[] = [];

  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await apiFetch<{
      items: RecordPayload[];
      total: number;
      size: number;
    }>(`/api/projects/${projectId}/records?page=${page}&size=${PAGE_SIZE}`);
    all.push(...(data.items ?? []));

    const total = data.total ?? 0;
    if (!data.items || data.items.length < PAGE_SIZE) break;
    if (page * PAGE_SIZE >= total) break;

    if (page === MAX_PAGES) {
      console.error(
        `[report] 项目 ${projectId} 记录数 ${total}，已达 ${MAX_PAGES} 页上限，本次聚合仍不完整`
      );
    }
  }

  return all.map(serializeRecord);
}
