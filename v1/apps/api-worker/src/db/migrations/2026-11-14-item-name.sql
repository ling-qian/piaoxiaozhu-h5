-- 2026-11-14 给 invoice_records 加商品名
--
-- 背景：账单批量入账时，OCR 返回的 line.description 被写进了 reason 列。
-- reason 的本意是「分类理由」，把商品名塞进去导致两件事做不了：
-- 一是无法按商品统计价格变化，二是备注与商品名混在一起没法区分。
--
-- 本迁移把商品名独立成列，并把已有账单行的描述回填过来。
-- 回填范围只取 line_no > 1：这类行来自账单批量入账，reason 存的就是描述；
-- 单张小票的 line_no 恒为 1，reason 是真正的分类理由，不能动。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE invoice_records ADD COLUMN item_name TEXT"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "UPDATE invoice_records SET item_name = TRIM(reason) WHERE line_no > 1 AND reason IS NOT NULL AND TRIM(reason) <> ''"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "CREATE INDEX IF NOT EXISTS ix_invoice_records_project_merchant ON invoice_records(project_id, merchant_name, invoice_date)"
-- 若 ALTER 报 duplicate column，说明这条已执行过，跳过即可。

ALTER TABLE invoice_records ADD COLUMN item_name TEXT;

-- 历史回填：这些行的 reason 实际是商品描述
UPDATE invoice_records
   SET item_name = TRIM(reason)
 WHERE line_no > 1 AND reason IS NOT NULL AND TRIM(reason) <> '';

-- 价格历史按「项目 + 供应商 + 日期」取数
CREATE INDEX IF NOT EXISTS ix_invoice_records_project_merchant
  ON invoice_records(project_id, merchant_name, invoice_date);
