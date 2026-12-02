-- 2026-12-01 收票回执与客户进度链接
--
-- 回执按「附件」一行：邮件 3 个附件 = 3 行，共享 message_id。
-- 失败也写回执，客户页才能看到「收到了但没读出来」。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --file=src/db/migrations/2026-12-01-intake.sql

CREATE TABLE IF NOT EXISTS intake_links (
  id           TEXT PRIMARY KEY,
  token        TEXT NOT NULL UNIQUE,
  user_id      TEXT NOT NULL,
  project_id   TEXT NOT NULL,
  label        TEXT,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_intake_links_project ON intake_links(project_id);
CREATE INDEX IF NOT EXISTS ix_intake_links_token ON intake_links(token);

CREATE TABLE IF NOT EXISTS intake_receipts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  project_id    TEXT NOT NULL,
  link_id       TEXT,
  channel       TEXT NOT NULL,
  status        TEXT NOT NULL,
  file_id       TEXT,
  record_id     TEXT,
  original_name TEXT,
  content_kind  TEXT,
  file_hash     TEXT,
  message_id    TEXT,
  from_addr     TEXT,
  subject       TEXT,
  error_code    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_intake_receipts_project_time
  ON intake_receipts(project_id, created_at);
CREATE INDEX IF NOT EXISTS ix_intake_receipts_user_time
  ON intake_receipts(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_intake_receipts_hash
  ON intake_receipts(file_hash);
CREATE INDEX IF NOT EXISTS ix_intake_receipts_link_time
  ON intake_receipts(link_id, created_at);
