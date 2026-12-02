/**
 * 邮件收票：用户把票据照片或 PDF 作为附件发到自己的专属地址，直接进最近的项目。
 *
 * 为什么要做这件事：注册、装应用、找上传按钮，每一步都在劝退。
 * 用户手上已经有票的时候，最省事的动作是「转发」。
 *
 * 四条边界：
 *   1. 收图片与 PDF。图片走视觉模型；数字版 PDF 先提文字层再走文本模型；
 *      扫描件/加密件提不出文字，保留原文件并标记 failed，进项目页「待确认」，
 *      不再静默跳过。
 *   2. 一封信最多处理 5 个附件，单个不超过 15MB。收票地址在邮件里传来传去，
 *      不设上限就等于把识别预算交给陌生人。
 *   3. 识别成功且入库才扣积分。识别失败不扣，与站内「确认入库才扣」一致。
 *   4. 识别失败也留档：没有原文件，用户连「哪封信没进来」都查不到。
 */
import PostalMime, { type Attachment } from "postal-mime";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { cosPresignGet, cosPresignPut, cosPublicUrl } from "./cos";
import { checkInvoice, deriveVerdict } from "./invoice-check";
import { findCreditOriginal, normalizeRedAmount } from "./credit";
import { flipLineSigns, insertRecordLines } from "./invoice-lines";
import { rematchAfterInvoice } from "./delivery-notes";
import { invoiceFingerprint } from "./invoice-identity";
import { buildDedupeKey, detectInvoiceStatus, findDuplicateRecord } from "./receipt-dedupe";
import {
  findFileByHash,
  finishIntake,
  intakeStatusOf,
  recordIntake,
  sha256Hex,
} from "./intake";
import type { Locale } from "./locale";
import type { OcrResult } from "./ocr";
import { recognize } from "./ocr";
import { recognizeTextViaLLM } from "./ocr-vision";
import { extractPdfText } from "./pdf-text";
import { COST_INVOICE_OCR, consumePoints } from "./points";
import { nowIso } from "./time";

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

/** 入库结果。needs_review 表示原文件已留档，等用户确认或手动补录 */
export type IngestStatus = "created" | "skipped" | "failed" | "needs_review";

export interface IngestResult {
  status: IngestStatus;
  recordId?: string;
  /** 落盘后的文件 id；失败/待确认也可能有，用于回执与待确认列表 */
  fileId?: string;
  /** 失败原因码，只写日志与接口，不直接展示 */
  reason?: string;
}

type AttachmentKind = "image" | "pdf";

function localeOf(env: Env): Locale {
  return env.REGION === "cn" ? "zh" : "en";
}

function extensionOf(filename: string, contentType: string): string | null {
  const byMime = IMAGE_TYPES[contentType.toLowerCase().trim()];
  if (byMime) return byMime;

  const dot = (filename || "").lastIndexOf(".");
  const ext = dot >= 0 ? filename.slice(dot).toLowerCase() : "";
  if ([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"].includes(ext)) {
    return ext === ".jpeg" ? ".jpg" : ext;
  }
  return null;
}

function isPdf(filename: string, contentType: string): boolean {
  const mime = contentType.toLowerCase().trim();
  if (mime === "application/pdf" || mime === "application/x-pdf") return true;
  return /\.pdf$/i.test(filename || "");
}

/** 附件内容可能是 ArrayBuffer / Uint8Array / 字符串，统一成 ArrayBuffer */
function toArrayBuffer(content: ArrayBuffer | Uint8Array | string): ArrayBuffer {
  if (content instanceof ArrayBuffer) return content;
  if (typeof content === "string") return new TextEncoder().encode(content).buffer as ArrayBuffer;
  return new Uint8Array(content).buffer;
}

/**
 * 落一个文件到对象存储并登记。
 *
 * `ocrStatus` 为 failed 时把 parse_status 一起标记失败：这类文件不会生成
 * 票据记录，靠项目页的「待确认」列表让用户看到。
 *
 * 存储未配置或上传失败时返回 null，但票据仍可入库。
 */
async function storeFile(
  env: Env,
  user: UserRow,
  projectId: string,
  bytes: ArrayBuffer,
  ext: string,
  kind: AttachmentKind,
  ocrStatus: "pending" | "failed" = "pending",
  source: "email" | "link" = "email",
  fileHash: string | null = null
): Promise<{ id: string; key: string; viewUrl: string } | null> {
  const { COS_BUCKET_NAME, COS_REGION, COS_SECRET_ID, COS_SECRET_KEY } = env;
  if (!COS_BUCKET_NAME || !COS_REGION || !COS_SECRET_ID || !COS_SECRET_KEY) return null;

  const id = crypto.randomUUID();
  const key = `uploads/${user.id}/${projectId}/${id}${ext}`;
  const common = {
    bucket: COS_BUCKET_NAME,
    region: COS_REGION,
    secretId: COS_SECRET_ID,
    secretKey: COS_SECRET_KEY,
    key,
  };

  const putUrl = await cosPresignPut({ ...common, expires: 600 });
  const put = await fetch(putUrl, { method: "PUT", body: bytes });
  if (!put.ok) {
    console.error("[inbound] 上传失败:", put.status, (await put.text()).slice(0, 120));
    return null;
  }

  await env.DB.prepare(
    `INSERT INTO invoice_files
       (id, project_id, user_id, file_url, file_key, source, ocr_status, parse_status, created_at, file_hash, content_kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      projectId,
      user.id,
      cosPublicUrl(COS_BUCKET_NAME, COS_REGION, key),
      key,
      source,
      ocrStatus,
      ocrStatus === "failed" ? "failed" : "pending",
      nowIso(),
      fileHash,
      kind
    )
    .run();

  return { id, key, viewUrl: await cosPresignGet({ ...common, expires: 3600 }) };
}

/** 识别结果的统一入库：扣分 → 存文件 → 查重 → 自检 → 写记录 */
async function saveRecognized(
  env: Env,
  user: UserRow,
  projectId: string,
  bytes: ArrayBuffer,
  ext: string,
  kind: AttachmentKind,
  data: OcrResult,
  source: "email" | "link" = "email",
  fileHash: string | null = null
): Promise<IngestResult> {
  const charged = await consumePoints(
    env.DB,
    user.id,
    COST_INVOICE_OCR,
    "consume_invoice_ocr",
    "邮件收票",
    nowIso()
  );
  if (!charged.ok) {
    console.warn("[inbound] 积分不足，未入库:", user.id);
    return { status: "skipped", reason: "no_points" };
  }

  const file = await storeFile(env, user, projectId, bytes, ext, kind, "pending", source, fileHash);

  const id = crypto.randomUUID();
  const ts = nowIso();
  // 模型漏了总额但读出了明细时，用明细合计兜底；否则这张票的金额为空，
  // 查重、统计、待补票据都会把它当成异常。
  const lineSum = data.lineItems?.length
    ? Math.round(data.lineItems.reduce((s, l) => s + l.amount, 0) * 100) / 100
    : null;
  const invoiceStatus = detectInvoiceStatus(data.rawText);
  // 红票金额统一存负数，项目统计与交付包求和自动抵扣
  const recordAmount = normalizeRedAmount(
    data.amount ?? (lineSum !== null && lineSum > 0 ? lineSum : null),
    invoiceStatus
  );
  const recordTaxAmount = normalizeRedAmount(data.taxAmount, invoiceStatus);
  const cents = recordAmount === null ? null : Math.round(recordAmount * 100);

  const fp = await invoiceFingerprint({
    invoiceType: null,
    invoiceCode: data.invoiceCode,
    invoiceNo: data.invoiceNo,
    sellerTaxNo: data.taxNo,
    invoiceDate: data.invoiceDate,
    totalAmountCents: cents,
  });
  const dedupeKey = buildDedupeKey({
    invoiceNo: data.invoiceNo,
    invoiceDate: data.invoiceDate,
    amountCents: cents,
  });

  let duplicateOf: string | null = null;
  let duplicateMatch: string | null = null;
  let relatedRecordId: string | null = null;
  let relatedMatch: string | null = null;
  const dup = await findDuplicateRecord(env.DB, user.id, {
    dedupeKey,
    fingerprint: fp?.[0] ?? null,
    excludeId: id,
  });
  if (invoiceStatus === "red") {
    if (dup) {
      relatedRecordId = dup.id;
      relatedMatch = "auto_key";
    } else {
      const hit = await findCreditOriginal(env.DB, user.id, {
        merchantName: data.merchantName,
        amount: recordAmount,
        invoiceDate: data.invoiceDate,
        excludeId: id,
      });
      relatedRecordId = hit?.id ?? null;
      relatedMatch = hit ? "auto_amount" : null;
    }
  } else {
    duplicateOf = dup?.id ?? null;
    duplicateMatch = dup?.match ?? null;
  }

  const checks = checkInvoice({
    invoiceCode: data.invoiceCode,
    invoiceNo: data.invoiceNo,
    sellerTaxNo: data.taxNo,
    invoiceDate: data.invoiceDate,
    totalAmountCents: cents,
    taxAmountCents:
      recordTaxAmount === null ? null : Math.round(Number(recordTaxAmount) * 100),
  });
  const verdict = deriveVerdict(checks);

  const note = data.invoiceWarning ?? data.category?.reason ?? null;

  await env.DB.prepare(
    `INSERT INTO invoice_records (
       id, project_id, file_id, user_id, direction, merchant_name, tax_no,
       amount, tax_amount, invoice_date, invoice_code, invoice_no,
       category_code, category_l1, category_l2, confidence, raw_text, reason,
       is_manual_corrected, created_at, updated_at,
       invoice_fingerprint, fingerprint_strength, duplicate_of,
       verify_status, verify_detail, verify_checked_at,
       dedupe_key, invoice_status, related_record_id, related_match,
       duplicate_match, dedupe_checked_at, is_invoice
     ) VALUES (?, ?, ?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      projectId,
      file?.id ?? null,
      user.id,
      data.merchantName,
      data.taxNo,
      recordAmount,
      recordTaxAmount,
      data.invoiceDate,
      data.invoiceCode,
      data.invoiceNo,
      data.category?.code ?? null,
      data.category?.l1 ?? null,
      data.category?.l2 ?? null,
      data.ocrConfidence,
      data.rawText,
      note,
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
      ts,
      data.isInvoice ? 1 : 0
    )
    .run();

  // 明细是分析维度，不是会计记录；写入失败不回滚抬头，只留下日志。
  if (data.lineItems?.length) {
    try {
      await insertRecordLines(env.DB, {
        recordId: id,
        userId: user.id,
        projectId,
        // 红票抬头是负数，明细也要同号，否则合计校验永远对不上
        lines:
          invoiceStatus === "red" ? flipLineSigns(data.lineItems) : data.lineItems,
        createdAt: ts,
      });
    } catch (e) {
      console.warn("[inbound] 行项目写入失败，抬头记录保留:", e);
    }
    // 新发票行入账后补跑一次勾稽；失败只记日志，不影响入库
    await rematchAfterInvoice(env.DB, user.id, projectId);
  }

  if (file) {
    await env.DB.prepare(
      "UPDATE invoice_files SET ocr_status = 'done', parse_status = 'done' WHERE id = ?"
    )
      .bind(file.id)
      .run();
  }

  return { status: "created", recordId: id, fileId: file?.id };
}

/**
 * 处理一张票据图片：识别 → 入库。
 *
 * 返回 `skipped` 时调用方不需要重试；`failed` 才值得记日志追查。
 */
export async function ingestReceiptImage(
  env: Env,
  user: UserRow,
  projectId: string,
  bytes: ArrayBuffer,
  filename: string,
  contentType: string,
  source: "email" | "link" = "email"
): Promise<IngestResult> {
  const ext = extensionOf(filename, contentType);
  if (!ext) {
    console.warn("[inbound] 跳过非图片附件:", filename, contentType);
    return { status: "skipped", reason: "not_image" };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    console.warn("[inbound] 附件大小不合法:", filename, bytes.byteLength);
    return { status: "skipped", reason: "bad_size" };
  }

  // 同一项目已收过这个文件：直接跳过，不 OCR、不扣分。
  // 客户链接上传最容易重复点按，这一步先把钱省下来。
  const fileHash = await sha256Hex(bytes);
  const existing = await findFileByHash(env.DB, user.id, projectId, fileHash);
  if (existing) {
    return { status: "skipped", reason: "duplicate_file", fileId: existing.id };
  }

  const res = await recognize(bytes, env, 60_000, localeOf(env));
  if (!res.ok || !res.data) {
    console.error("[inbound] 识别失败:", filename, res.failure, res.message);
    return { status: "failed", reason: res.failure ?? "recognize_failed" };
  }

  return saveRecognized(env, user, projectId, bytes, ext, "image", res.data, source, fileHash);
}

/**
 * 处理一份 PDF：提文字 → 文本识别 → 入库。
 *
 * 提不出文字（扫描件、加密件、损坏件）时不写票据记录，但把原文件留在
 * invoice_files 里并标记 failed。项目页的「待确认」列表会把它列出来，
 * 用户能看到「这封信收到了，只是没读出来」。
 */
export async function ingestReceiptPdf(
  env: Env,
  user: UserRow,
  projectId: string,
  bytes: ArrayBuffer,
  filename: string,
  contentType: string,
  source: "email" | "link" = "email"
): Promise<IngestResult> {
  if (!isPdf(filename, contentType)) {
    return { status: "skipped", reason: "not_pdf" };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    console.warn("[inbound] PDF 大小不合法:", filename, bytes.byteLength);
    return { status: "skipped", reason: "bad_size" };
  }

  const fileHash = await sha256Hex(bytes);
  const existing = await findFileByHash(env.DB, user.id, projectId, fileHash);
  if (existing) {
    return { status: "skipped", reason: "duplicate_file", fileId: existing.id };
  }

  const extracted = await extractPdfText(bytes);
  if (!extracted.ok) {
    console.warn("[inbound] PDF 提不出文字:", filename, extracted.reason, extracted.message);
    const file = await storeFile(env, user, projectId, bytes, ".pdf", "pdf", "failed", source, fileHash);
    if (!file) console.warn("[inbound] PDF 未能留档（对象存储不可用）:", filename);
    return { status: "needs_review", reason: extracted.reason, fileId: file?.id };
  }

  const res = await recognizeTextViaLLM(extracted.text, env, localeOf(env));
  if (!res.ok || !res.data) {
    console.error("[inbound] PDF 识别失败:", filename, res.failure, res.message);
    const file = await storeFile(env, user, projectId, bytes, ".pdf", "pdf", "failed", source, fileHash);
    if (!file) console.warn("[inbound] PDF 未能留档（对象存储不可用）:", filename);
    return { status: "failed", reason: res.failure ?? "recognize_failed", fileId: file?.id };
  }

  // 原文由我们写入：模型只负责抽字段，不复述整篇文档
  const data: OcrResult = { ...res.data, rawText: extracted.text.slice(0, 8_000) };
  return saveRecognized(env, user, projectId, bytes, ".pdf", "pdf", data, source, fileHash);
}

/** 找用户最近的项目；一个项目都没有就建一个，否则收来的票无处安放 */
export async function resolveProjectId(env: Env, user: UserRow): Promise<string> {
  const existing = await env.DB.prepare(
    "SELECT id FROM projects WHERE user_id = ? AND status != 'deleted' ORDER BY created_at DESC LIMIT 1"
  )
    .bind(user.id)
    .first<{ id: string }>();
  if (existing) return existing.id;

  const id = crypto.randomUUID();
  const isCn = env.REGION === "cn";
  await env.DB.prepare(
    `INSERT INTO projects (id, user_id, name, currency, status, created_at)
     VALUES (?, ?, ?, ?, 'draft', ?)`
  )
    .bind(id, user.id, isCn ? "邮件收票" : "Email receipts", isCn ? "CNY" : "USD", nowIso())
    .run();
  return id;
}

/**
 * 收票分支：`r-<token>@<INBOX_DOMAIN>` 的信。
 *
 * 由 `mail-router.ts` 按收件域分过来。token 认不出就退信：
 * 子域上也可能有写错地址的信，静默丢弃等于把那些信吞掉。
 */
export async function handleReceiptEmail(message: ForwardableEmailMessage, env: Env): Promise<void> {
  const to = (message.to ?? "").trim().toLowerCase();
  const match = /^r-([0-9a-f]{16,64})@/.exec(to);
  if (!match) {
    // 地址前缀不对也走到这里（子域可能配了 catch-all）。退信而不是丢弃：
    // 丢弃会让发信人以为信已送达。
    console.warn("[inbound] 收件地址格式不认:", to);
    message.setReject("No such recipient");
    return;
  }

  const user = await env.DB.prepare("SELECT * FROM users WHERE inbox_token = ?")
    .bind(match[1])
    .first<UserRow>();
  if (!user) {
    console.warn("[inbound] token 没有对应账号:", to);
    message.setReject("No such recipient");
    return;
  }

  let parsed: Awaited<ReturnType<typeof PostalMime.parse>>;
  try {
    parsed = await PostalMime.parse(message.raw);
  } catch (e) {
    console.error("[inbound] MIME 解析失败:", e);
    return;
  }

  // 图片与 PDF 都收；其他附件（Word、压缩包）仍然跳过，但会在日志里留痕
  const supported = (parsed.attachments ?? []).flatMap((att: Attachment): Array<{
    att: Attachment;
    kind: AttachmentKind;
  }> => {
    const filename = att.filename ?? "";
    const contentType = att.mimeType ?? "";
    if (extensionOf(filename, contentType)) return [{ att, kind: "image" }];
    if (isPdf(filename, contentType)) return [{ att, kind: "pdf" }];
    return [];
  });

  if (supported.length === 0) {
    console.warn("[inbound] 没有可识别的图片或 PDF 附件:", to);
    // 退信而不是静默丢弃：发信人至少知道这封信没被接收
    message.setReject("No supported attachments: send JPG/PNG/WebP/HEIC images or PDF files");
    return;
  }

  const projectId = await resolveProjectId(env, user);
  const limit = Math.min(supported.length, MAX_ATTACHMENTS);

  const messageId = message.headers.get("message-id");
  const subject = message.headers.get("subject");

  for (const { att, kind } of supported.slice(0, limit)) {
    const bytes = toArrayBuffer(att.content);
    const fileHash = await sha256Hex(bytes);

    // 先记「已收到」，再处理：识别失败也要留下这封信来过的证据
    const receiptId = await recordIntake(env.DB, {
      userId: user.id,
      projectId,
      channel: "email",
      status: "received",
      originalName: att.filename ?? null,
      contentKind: kind,
      fileHash,
      messageId,
      fromAddr: message.from,
      subject,
    });

    const result =
      kind === "pdf"
        ? await ingestReceiptPdf(env, user, projectId, bytes, att.filename ?? "", att.mimeType ?? "")
        : await ingestReceiptImage(env, user, projectId, bytes, att.filename ?? "", att.mimeType ?? "");

    await finishIntake(env.DB, receiptId, {
      status: intakeStatusOf(result.status),
      fileId: result.fileId,
      recordId: result.recordId,
      errorCode: result.reason,
    });

    console.log("[inbound] 附件处理完成:", att.filename, kind, result.status, result.reason ?? "");
  }

  if (supported.length > limit) {
    console.warn(`[inbound] 附件 ${supported.length} 个，只处理前 ${limit} 个`);
  }
}
