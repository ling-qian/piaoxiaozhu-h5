-- 2026-12-01 行项目与红票跟踪
--
-- 行项目单独一张表：invoice_records 一行代表一笔会计记录（金额=票面总额），
-- 明细只服务价格历史与展示；若把明细也写成 invoice_records，报表会重复计数。
--
-- credit_expectations 跟踪「已申请红票、还没收到」的蓝票，只做提醒，不落账。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --file=src/db/migrations/2026-12-01-record-lines.sql

CREATE TABLE IF NOT EXISTS invoice_record_lines (
  id          TEXT PRIMARY KEY,
  record_id   TEXT NOT NULL REFERENCES invoice_records(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  project_id  TEXT NOT NULL,
  line_no     INTEGER NOT NULL,
  item_name   TEXT,
  quantity    REAL,
  unit        TEXT,
  unit_price  REAL,
  amount      REAL NOT NULL,
  tax_amount  REAL,
  -- item / freight / discount / deposit / fee
  line_type   TEXT NOT NULL DEFAULT 'item',
  confidence  REAL,
  raw_line    TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_record_lines_record
  ON invoice_record_lines(record_id, line_no);
CREATE INDEX IF NOT EXISTS ix_record_lines_project
  ON invoice_record_lines(project_id, user_id);

CREATE TABLE IF NOT EXISTS credit_expectations (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  project_id      TEXT NOT NULL,
  record_id       TEXT NOT NULL REFERENCES invoice_records(id) ON DELETE CASCADE,
  expected_amount REAL,
  expected_date   TEXT,
  -- open / received / cancelled
  status          TEXT NOT NULL DEFAULT 'open',
  note            TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
-- 同一张蓝票同时只允许一个未结的待收提醒
CREATE UNIQUE INDEX IF NOT EXISTS ux_credit_expectations_open
  ON credit_expectations(record_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS ix_credit_expectations_project
  ON credit_expectations(project_id, status, expected_date);

ALTER TABLE invoice_records ADD COLUMN related_match TEXT;

-- 上一轮已自动关联的红票补标记来源
UPDATE invoice_records SET related_match = 'auto_key'
 WHERE related_record_id IS NOT NULL AND related_match IS NULL;

-- 红票金额统一为负数，让项目统计/报表/交付包自动抵扣；重复执行无副作用
UPDATE invoice_records SET amount = -ABS(amount)
 WHERE invoice_status = 'red' AND amount > 0;
UPDATE invoice_records SET tax_amount = -ABS(tax_amount)
 WHERE invoice_status = 'red' AND tax_amount > 0;
