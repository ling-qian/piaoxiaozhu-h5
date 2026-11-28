/**
 * 免费下载的 QuickBooks CSV 模板。
 *
 * 和线上导出保持同一套口径：UTF-8 带 BOM、CRLF、支出为负、两位小数。
 * 示例行故意留三条（两笔支出、一笔收入），让人一眼看出符号方向；
 * 页面上已写明导入前删掉。
 *
 * 单独做成路由而不是放 public/：BOM 和 CRLF 必须逐字节可控，
 * 静态文件经过构建链路容易丢掉 BOM，Excel 打开中文就乱码。
 */

const THREE_COLUMN = [
  "Date,Description,Amount",
  "2026-11-03,Golden Gate Produce · Food & ingredients · INV-88213,-428.50",
  "2026-11-05,DoorDash · Platform fees · 1105,-67.20",
  "2026-11-08,Main Street Kitchen · Food & ingredients · INV-2291,1250.00",
];

const SIX_COLUMN = [
  "Date,Description,Amount,Vendor,Class,Account",
  "2026-11-03,Golden Gate Produce · Food & ingredients · INV-88213,-428.50,Golden Gate Produce,Food & ingredients,",
  "2026-11-05,DoorDash · Platform fees · 1105,-67.20,DoorDash,Platform fees,",
  "2026-11-08,Main Street Kitchen · Food & ingredients · INV-2291,1250.00,Main Street Kitchen,Food & ingredients,",
];

export function GET(request: Request) {
  const full = new URL(request.url).searchParams.get("format") === "full";
  const rows = full ? SIX_COLUMN : THREE_COLUMN;
  const body = "\uFEFF" + rows.join("\r\n") + "\r\n";

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="sortreceipts-quickbooks-${full ? "6col" : "3col"}.csv"`,
      "Cache-Control": "public, max-age=3600",
    },
  });
}
