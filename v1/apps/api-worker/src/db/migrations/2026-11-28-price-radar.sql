-- 2026-11-28 价格雷达：账单行的数量、单位与单价
--
-- 背景：价格历史原来只有「整行金额」，采购量一变就会被误读成涨价。
-- 价格雷达要回答的是「同一商品这次进货的单价，比上次贵了多少」，
-- 所以必须把账单上的数量、单位、单价单独存下来。
--
-- 老数据不需要回填：quantity / unit / unit_price 都是 NULL，
-- 聚合时会退回「整行金额」口径，并在接口里用 basis 明示。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE invoice_records ADD COLUMN quantity REAL"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE invoice_records ADD COLUMN unit TEXT"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE invoice_records ADD COLUMN unit_price REAL"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "CREATE INDEX IF NOT EXISTS ix_invoice_records_project_item ON invoice_records(project_id, direction, item_name, invoice_date)"
-- 若 ALTER 报 duplicate column，说明这条已执行过，跳过即可。

ALTER TABLE invoice_records ADD COLUMN quantity REAL;
ALTER TABLE invoice_records ADD COLUMN unit TEXT;
ALTER TABLE invoice_records ADD COLUMN unit_price REAL;

-- 价格雷达按「项目 + 商品 + 日期」找最近两次进价
CREATE INDEX IF NOT EXISTS ix_invoice_records_project_item
  ON invoice_records(project_id, direction, item_name, invoice_date);
