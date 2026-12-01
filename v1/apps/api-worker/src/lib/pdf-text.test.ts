/**
 * PDF 文本提取的回归。
 *
 * 手写最小 PDF 而不是放样例文件：测试要验证的是「有文字层 / 没文字层 /
 * 坏文件」三种分支，样例文件既占仓库，也会让失败原因变得不直观。
 */

import { describe, expect, it } from "vitest";

import { extractPdfText } from "./pdf-text";

/** 生成一个 N 页的最小 PDF，每页写入一行文字（空串表示没有文字层） */
function buildPdf(pages: string[]): ArrayBuffer {
  const fontId = 3;
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  pages.forEach((text, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    const stream = text ? `BT /F1 12 Tf 72 720 Td (${text}) Tj ET` : "";

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets.slice(1)) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new TextEncoder().encode(pdf);
  return bytes.buffer as ArrayBuffer;
}

describe("extractPdfText", () => {
  it("提取数字版 PDF 的文字层", async () => {
    const result = await extractPdfText(buildPdf(["Invoice 123 paid"]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toBe(1);
    expect(result.usedPages).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.text).toContain("Invoice 123 paid");
  });

  it("多页 PDF 逐页提取并带页码分隔", async () => {
    const result = await extractPdfText(buildPdf(["Supplier statement", "Page two total 88.00"]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toBe(2);
    expect(result.text).toContain("--- page 1 ---");
    expect(result.text).toContain("--- page 2 ---");
    expect(result.text).toContain("Page two total 88.00");
  });

  it("扫描件没有文字层时返回 no_text，而不是空字符串", async () => {
    const result = await extractPdfText(buildPdf([""]));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("no_text");
  });

  it("损坏的 PDF 返回 invalid，不抛异常", async () => {
    const garbage = new TextEncoder().encode("this is definitely not a pdf");
    const result = await extractPdfText(garbage.buffer as ArrayBuffer);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid");
  });
});
