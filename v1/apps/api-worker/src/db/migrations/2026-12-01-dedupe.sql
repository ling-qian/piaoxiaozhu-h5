-- 2026-12-01 查重升级：三字段业务键、红冲状态与首次重复来源
--
-- 背景：现有强指纹只含「票种 + 代码 + 号码」，跨年同号会误报；
-- 弱指纹要求税号 + 日期 + 金额，缺一不可。全电发票只剩 20 位号码，
-- 查重应改成「号码 + 开票日期 + 价税合计」三字段组合。
--
-- dedupe_key 用明文规范化串，不哈希：可索引、可回填、可排障。
-- 旧 invoice_fingerprint 保留，用于历史记录兼容。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --file=src/db/migrations/2026-12-01-dedupe.sql
-- 若 ALTER 报 duplicate column，说明这条已执行过，跳过即可。

ALTER TABLE invoice_records ADD COLUMN dedupe_key TEXT;
ALTER TABLE invoice_records ADD COLUMN invoice_status TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE invoice_records ADD COLUMN related_record_id TEXT;
ALTER TABLE invoice_records ADD COLUMN duplicate_match TEXT;
-- 标记该行是否跑过回填：没有票号/日期/金额的行 dedupe_key 会一直是 NULL，
-- 只靠 dedupe_key IS NULL 回填会反复扫到它们。
ALTER TABLE invoice_records ADD COLUMN dedupe_checked_at TEXT;

CREATE INDEX IF NOT EXISTS ix_invoice_records_user_dedupe
  ON invoice_records(user_id, dedupe_key);
