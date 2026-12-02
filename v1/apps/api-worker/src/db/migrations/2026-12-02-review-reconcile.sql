-- 2026-12-02 复核队列与送货/退货/补送勾稽
--
-- 复核队列：记录识别后是否已人工处理，以及「模型明确说不是票据」的标记。
-- 勾稽：送货/退货/补送先做手动登记，行项目与发票行自动/手工关联。
--
-- 执行方式：
--   npx wrangler d1 execute piaoxiaozhu --remote --file=src/db/migrations/2026-12-02-review-reconcile.sql
-- 若 ALTER 报 duplicate column，说明已执行过，跳过对应语句即可。

ALTER TABLE invoice_records ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE invoice_records ADD COLUMN reviewed_at TEXT;
ALTER TABLE invoice_records ADD COLUMN is_invoice INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS ix_invoice_records_review
  ON invoice_records(project_id, review_status, confidence);

CREATE TABLE IF NOT EXISTS delivery_notes (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  project_id    TEXT NOT NULL,
  -- delivery / return / redelivery
  kind          TEXT NOT NULL,
  merchant_name TEXT,
  note_no       TEXT,
  note_date     TEXT,
  amount        REAL,
  note          TEXT,
  -- open / ignored
  status        TEXT NOT NULL DEFAULT 'open',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_delivery_notes_project
  ON delivery_notes(project_id, note_date);

CREATE TABLE IF NOT EXISTS delivery_note_lines (
  id                TEXT PRIMARY KEY,
  note_id           TEXT NOT NULL REFERENCES delivery_notes(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL,
  project_id        TEXT NOT NULL,
  line_no           INTEGER NOT NULL,
  item_name         TEXT NOT NULL,
  quantity          REAL,
  unit              TEXT,
  unit_price        REAL,
  amount            REAL,
  invoice_line_id   TEXT,
  invoice_record_id TEXT,
  -- unmatched / matched / mismatch
  match_status      TEXT NOT NULL DEFAULT 'unmatched',
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_delivery_lines_note
  ON delivery_note_lines(note_id, line_no);
CREATE INDEX IF NOT EXISTS ix_delivery_lines_project
  ON delivery_note_lines(project_id, match_status);
CREATE INDEX IF NOT EXISTS ix_delivery_lines_invoice
  ON delivery_note_lines(invoice_line_id);
