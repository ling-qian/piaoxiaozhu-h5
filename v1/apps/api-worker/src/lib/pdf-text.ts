/**
 * PDF 文本提取。
 *
 * 供应商发来的发票多为 PDF，而视觉模型只吃图片；数字版 PDF 本身带文字层，
 * 直接把文字交给文本模型，比先渲染成图片再识别更省、更准。
 *
 * 三条边界：
 *   1. 只取前 20 页、前 3 万字。多页对账单常见，但一页页读下去会吃掉
 *      Worker 的 CPU 预算，截断比超时好。
 *   2. 扫描件没有文字层，提取结果为空。这种 PDF 不能当「没收到」：
 *      调用方要保留原文件并标记待确认。
 *   3. 加密/损坏的 PDF 同样返回可解释的原因，不抛异常给上层。
 */

import { getDocumentProxy } from "unpdf";

/** 最多读 20 页：再长的单据通常也不是一张票 */
export const MAX_PDF_PAGES = 20;
/** 最多 3 万字：约等于 30 页 A4 的纯文本，足够模型抓字段 */
export const MAX_PDF_CHARS = 30_000;
/** 少于这个长度视为没有文字层，按扫描件处理 */
const MIN_TEXT_CHARS = 20;

export type PdfTextFailure = "no_text" | "encrypted" | "invalid";

export interface PdfTextSuccess {
  ok: true;
  /** 合并后的文本，已截断到 MAX_PDF_CHARS */
  text: string;
  /** 文档总页数 */
  pages: number;
  /** 实际读取的页数 */
  usedPages: number;
  /** 是否因页数或字数上限被截断 */
  truncated: boolean;
}

export interface PdfTextError {
  ok: false;
  reason: PdfTextFailure;
  /** 日志用的一句话，不直接展示给用户 */
  message: string;
}

export type PdfTextResult = PdfTextSuccess | PdfTextError;

/** 把 pdf.js 的错误归成三类，上层据此决定「留档待确认」的文案 */
function classifyError(e: unknown): PdfTextError {
  const name = e instanceof Error ? e.name : "";
  const message = e instanceof Error ? e.message : String(e);

  if (name === "PasswordException" || /password/i.test(message)) {
    return { ok: false, reason: "encrypted", message: "PDF 已加密，需要密码才能读取" };
  }
  return { ok: false, reason: "invalid", message: `PDF 解析失败：${message.slice(0, 120)}` };
}

/**
 * 提取 PDF 的文字层。
 *
 * 自己逐页取 `getTextContent()` 而不用 `extractText()`：后者会把整本文档
 * 一次读完，页数上限就失去意义。
 */
export async function extractPdfText(bytes: ArrayBuffer): Promise<PdfTextResult> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;

  try {
    doc = await getDocumentProxy(new Uint8Array(bytes));
    const totalPages = doc.numPages;
    const usedPages = Math.min(totalPages, MAX_PDF_PAGES);
    const parts: string[] = [];
    let chars = 0;
    let truncated = totalPages > usedPages;

    for (let pageNo = 1; pageNo <= usedPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
        .join("");

      if (pageText.trim()) {
        // 页与页之间空一行：模型读多页账单时能分清页码边界
        parts.push(`--- page ${pageNo} ---\n${pageText}`);
        chars += pageText.length;
      }
      if (chars >= MAX_PDF_CHARS) {
        truncated = true;
        break;
      }
    }

    const text = parts
      .join("\n\n")
      .replace(/[ \t]+\n/g, "\n")
      .trim()
      .slice(0, MAX_PDF_CHARS);

    if (text.length < MIN_TEXT_CHARS) {
      return {
        ok: false,
        reason: "no_text",
        message: `PDF 没有可提取的文字层（共 ${totalPages} 页），可能是扫描件`,
      };
    }

    return { ok: true, text, pages: totalPages, usedPages, truncated };
  } catch (e) {
    return classifyError(e);
  } finally {
    // 释放交给 loadingTask：pdf.js 6 的 PDFDocumentProxy 本身没有 destroy
    await doc?.loadingTask.destroy().catch(() => undefined);
  }
}
