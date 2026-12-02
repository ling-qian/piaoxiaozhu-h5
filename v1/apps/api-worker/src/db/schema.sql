-- 票小助 D1 数据库结构
--
-- 与 PostgreSQL 版逐字段对应。几处刻意的映射：
--   uuid        → TEXT     （存 36 位标准格式，便于和前端、旧数据直接对齐）
--   timestamptz → TEXT     （统一存 ISO 8601 UTC，形如 2026-10-23T07:00:00.000Z。
--                            定长格式可以用字符串比较代替时间比较，且跨时区不丢信息）
--   numeric     → REAL     （金额保留两位；D1 无 decimal 类型）
--   boolean     → INTEGER  （0/1）
--
-- 时间字段一律由应用层写入 UTC 字符串，不依赖数据库默认值——
-- 这样本地 SQLite 与线上 D1 行为一致，也避免时区隐式转换。

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- 用户
CREATE TABLE IF NOT EXISTS users (
  id                      TEXT PRIMARY KEY,
  openid                  TEXT NOT NULL UNIQUE,
  unionid                 TEXT,
  phone                   TEXT UNIQUE,
  -- 邮箱登录（H5 用）：小程序走 wx.login，网页端没有 code 可换，需要独立凭证
  email                   TEXT UNIQUE,
  -- PBKDF2-SHA256 哈希，格式 pbkdf2$迭代次数$盐$摘要（盐与摘要均为 base64url）
  password_hash           TEXT,
  nickname                TEXT,
  avatar_url              TEXT,
  plan_code               TEXT NOT NULL DEFAULT 'free',
  quota_total             INTEGER NOT NULL DEFAULT 10,
  quota_used              INTEGER NOT NULL DEFAULT 0,
  created_at              TEXT NOT NULL,
  plan_expires_at         TEXT,
  plan_remind_stage       TEXT,
  plan_remind_expires_at  TEXT,
  plan_remind_sent_at     TEXT,
  -- 邮件收票地址里的随机段：r-<inbox_token>@in.qianling-tech.top
  inbox_token             TEXT,
  -- 1 = 用户退订了「本月发现」邮件，定时任务跳过
  email_opt_out           INTEGER NOT NULL DEFAULT 0,
  -- owner（老板，默认）/ accountant（合作会计，认领邀请码后由服务端写入）。
  -- 会计用同一套注册登录，只是多一个只读工作台。
  role                    TEXT NOT NULL DEFAULT 'owner'
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_openid  ON users(openid);
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_phone   ON users(phone);
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email   ON users(email);
CREATE INDEX        IF NOT EXISTS ix_users_unionid ON users(unionid);

-- ---------------------------------------------------------------- 客户
CREATE TABLE IF NOT EXISTS customers (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  industry       TEXT,
  contact_name   TEXT,
  contact_phone  TEXT,
  remark         TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_customers_user_id ON customers(user_id);

-- ---------------------------------------------------------------- 项目
CREATE TABLE IF NOT EXISTS projects (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id   TEXT REFERENCES customers(id) ON DELETE SET NULL,
  name          TEXT NOT NULL,
  -- 记账币种（ISO 4217）。币种跟着项目走，不是跟着站点走：
  -- 同一个用户可能同时记人民币和美元的店，混在一起算总额没有意义。
  currency      TEXT NOT NULL DEFAULT 'USD',
  industry      TEXT,
  report_month  TEXT,
  status        TEXT NOT NULL DEFAULT 'draft',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_projects_user_id     ON projects(user_id);
CREATE INDEX IF NOT EXISTS ix_projects_customer_id ON projects(customer_id);

-- ---------------------------------------------------------------- 票据文件
CREATE TABLE IF NOT EXISTS invoice_files (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_url      TEXT NOT NULL,
  file_key      TEXT NOT NULL,
  source        TEXT NOT NULL,
  ocr_status    TEXT NOT NULL DEFAULT 'pending',
  parse_status  TEXT NOT NULL DEFAULT 'pending',
  created_at    TEXT NOT NULL,
  file_hash     TEXT,
  content_kind  TEXT NOT NULL DEFAULT 'invoice'
);
CREATE INDEX IF NOT EXISTS ix_invoice_files_project_id ON invoice_files(project_id);
CREATE INDEX IF NOT EXISTS ix_invoice_files_user_id    ON invoice_files(user_id);
CREATE INDEX IF NOT EXISTS ix_invoice_files_file_hash  ON invoice_files(file_hash);

-- ---------------------------------------------------------------- 票据记录
CREATE TABLE IF NOT EXISTS invoice_records (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file_id               TEXT REFERENCES invoice_files(id) ON DELETE SET NULL,
  user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direction             TEXT NOT NULL,
  merchant_name         TEXT,
  tax_no                TEXT,
  amount                REAL,
  tax_amount            REAL,
  invoice_date          TEXT,
  category_code         TEXT,
  category_l1           TEXT,
  category_l2           TEXT,
  confidence            REAL,
  raw_text              TEXT,
  reason                TEXT,
  -- 账单明细的商品/项目名，价格历史按它分组。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-11-14-item-name.sql
  item_name             TEXT,
  -- 账单行的数量、单位与单价；老数据为 NULL，价格雷达退回整行金额口径。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-11-28-price-radar.sql
  quantity              REAL,
  unit                  TEXT,
  unit_price            REAL,
  is_manual_corrected   INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  invoice_code          TEXT,
  invoice_no            TEXT,
  invoice_fingerprint   TEXT,
  fingerprint_strength  TEXT,
  duplicate_of          TEXT,
  verify_status         TEXT,
  verify_detail         TEXT,
  verify_checked_at     TEXT,
  -- 供应商对账单拆出来的行号，从 1 开始；单张小票恒为 1。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-11-01-line-no.sql
  line_no               INTEGER NOT NULL DEFAULT 1,
  -- 查重业务键：v1|发票号|开票日期|价税合计（分）；三字段不齐时为 NULL。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-12-01-dedupe.sql
  dedupe_key            TEXT,
  -- normal / red；红冲票不参与重复检测。
  invoice_status        TEXT NOT NULL DEFAULT 'normal',
  -- 红冲票关联的原蓝票。
  related_record_id     TEXT,
  -- 红票关联来源：auto_key / auto_amount / manual。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-12-01-record-lines.sql
  related_match         TEXT,
  -- 命中重复时的匹配方式：dedupe_key / legacy_fingerprint。
  duplicate_match       TEXT,
  -- 人工放行「不是重复」的时间；非空时不再算重复、不进复核与异常清单。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-12-02-duplicate-release.sql
  duplicate_released_at TEXT,
  -- 该行是否跑过查重回填；没票号/日期/金额的行 key 恒为 NULL，靠它避免反复扫描。
  dedupe_checked_at     TEXT,
  -- 复核状态：pending / confirmed / ignored。
  -- 线上库是后加的列，迁移脚本见 db/migrations/2026-12-02-review-reconcile.sql
  review_status         TEXT NOT NULL DEFAULT 'pending',
  reviewed_at           TEXT,
  -- 识别结果是否明确为票据；0 进复核队列。
  is_invoice            INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_invoice_records_project_id ON invoice_records(project_id);
CREATE INDEX IF NOT EXISTS ix_invoice_records_user_id    ON invoice_records(user_id);
CREATE INDEX IF NOT EXISTS ix_invoice_records_file_id    ON invoice_records(file_id);
-- 对账单按文件取明细并按行号排序，走这条索引
CREATE INDEX IF NOT EXISTS ix_invoice_records_file_line  ON invoice_records(file_id, line_no);
CREATE INDEX IF NOT EXISTS ix_invoice_records_invoice_no ON invoice_records(invoice_no);
CREATE INDEX IF NOT EXISTS ix_invoice_records_fingerprint ON invoice_records(invoice_fingerprint);
-- 查重按用户 + 三字段业务键，跨项目/跨客户在同一账号内生效
CREATE INDEX IF NOT EXISTS ix_invoice_records_user_dedupe
  ON invoice_records(user_id, dedupe_key);
-- 报表与筛选最常用的组合（项目 + 方向 + 日期），避免全表扫
CREATE INDEX IF NOT EXISTS ix_invoice_records_report
  ON invoice_records(project_id, direction, invoice_date);
-- 价格历史按「项目 + 供应商 + 日期」取数
CREATE INDEX IF NOT EXISTS ix_invoice_records_project_merchant
  ON invoice_records(project_id, merchant_name, invoice_date);
-- 价格雷达按「项目 + 商品 + 日期」找最近两次进价
CREATE INDEX IF NOT EXISTS ix_invoice_records_project_item
  ON invoice_records(project_id, direction, item_name, invoice_date);

-- ---------------------------------------------------------------- 收票回执
--
-- 每次收票（邮件附件/网页上传/客户链接）一行。与 invoice_files 分开：
-- 后者只在文件真正落到对象存储时存在，而失败尝试、邮件元数据也要留痕。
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

-- 客户免登录进度链接。与 report_snapshots.share_token 分开：
-- 交付包是月结快照，这里是实时收票进度，生命周期与权限不同。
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

-- ---------------------------------------------------------------- 行项目与红票
--
-- 发票明细行只服务价格历史与展示，不进会计汇总：
-- invoice_records 一行代表一笔会计记录（金额=票面总额），明细不是独立支出。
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

-- 待收红票提醒：蓝票上标记「已申请红票」，红票关联后核销。
-- 只做提醒，不影响金额与报表。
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_credit_expectations_open
  ON credit_expectations(record_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS ix_credit_expectations_project
  ON credit_expectations(project_id, status, expected_date);

-- ---------------------------------------------------------------- 送货/退货/补送勾稽
--
-- 单据先做手动登记；行项目与发票行自动或手工关联。
-- 勾稽结果只做差异提示，不改会计记录金额。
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

-- ---------------------------------------------------------------- 积分
CREATE TABLE IF NOT EXISTS quota_logs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  delta       INTEGER NOT NULL,
  reason      TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_quota_logs_user_id ON quota_logs(user_id);
CREATE INDEX IF NOT EXISTS ix_quota_logs_user_action_time
  ON quota_logs(user_id, action, created_at);

-- ---------------------------------------------------------------- 套餐与订单
CREATE TABLE IF NOT EXISTS plans (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  quota          INTEGER NOT NULL DEFAULT 0,
  price_cents    INTEGER NOT NULL DEFAULT 0,
  features       TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  project_limit  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_code       TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  transaction_id  TEXT,
  status          TEXT NOT NULL DEFAULT 'pending',
  paid_at         TEXT,
  created_at      TEXT NOT NULL,
  period_months   INTEGER NOT NULL DEFAULT 1,
  -- 币种与支付渠道。金额单位随币种走：CNY 是分，USD 是美分。
  -- 不存符号也不存小数，避免浮点误差带进支付金额。
  currency        TEXT NOT NULL DEFAULT 'CNY',
  -- wechat / stripe / paypal
  provider        TEXT NOT NULL DEFAULT 'wechat'
);
CREATE INDEX IF NOT EXISTS ix_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS ix_orders_transaction ON orders(transaction_id);

-- ---------------------------------------------------------------- 营业额
--
-- 每天一行营业额，用来算毛利。同一天重复提交按覆盖处理：
-- 用户改错数字时应该改当天，而不是再多出一条。
CREATE TABLE IF NOT EXISTS daily_sales (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- 定长 YYYY-MM-DD，按月取数用 substr(sale_date, 1, 7) 比较
  sale_date   TEXT NOT NULL,
  amount      REAL NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_daily_sales_project_date ON daily_sales(project_id, sale_date);
CREATE INDEX IF NOT EXISTS ix_daily_sales_user ON daily_sales(user_id, sale_date);

-- ---------------------------------------------------------------- 报表快照
CREATE TABLE IF NOT EXISTS report_snapshots (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL DEFAULT 1,
  summary      TEXT,
  detail_json  TEXT,
  share_token  TEXT UNIQUE,
  status       TEXT NOT NULL DEFAULT 'draft',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_report_snapshots_project ON report_snapshots(project_id);
CREATE INDEX IF NOT EXISTS ix_report_snapshots_share ON report_snapshots(share_token);

-- ---------------------------------------------------------------- 会计合作
--
-- 每位合作的会计拿一个短码，自己转发给客户。注册时把码记进 referrals，
-- 之后按这个码统计「带来了几个注册、几个付费」。
-- 码不可改：改码等于让已经发出去的链接和已记录的归因断掉。
CREATE TABLE IF NOT EXISTS partners (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  contact     TEXT,
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  TEXT NOT NULL,
  -- 认领时校验的预留邮箱；为空表示不校验
  email       TEXT,
  -- 认领后的账号。NULL = 还没人认领，唯一索引允许多个 NULL
  user_id     TEXT
);
CREATE INDEX IF NOT EXISTS ix_partners_status ON partners(status);
CREATE UNIQUE INDEX IF NOT EXISTS ix_partners_user ON partners(user_id);

CREATE TABLE IF NOT EXISTS referrals (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  partner_code  TEXT NOT NULL,
  source        TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_referrals_partner ON referrals(partner_code, created_at);

-- 注册来源。每个用户一行，注册时写一次。
-- 与 referrals 分开：会计推荐码回答「谁带来的」，这张表回答「哪个渠道带来的」。
CREATE TABLE IF NOT EXISTS signup_sources (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,
  medium      TEXT,
  campaign    TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_signup_sources_source ON signup_sources(source, created_at);

-- ---------------------------------------------------------------- 邮箱验证码
--
-- 注册前先证明邮箱是真实可收信的。只存验证码的哈希，不存明文：
-- 库被拖走也换不回能用的验证码。
--
-- ip_hash 存的是 IP 加服务端密钥的哈希，只用来按来源限流，不留原始 IP。
CREATE TABLE IF NOT EXISTS email_verifications (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  ip_hash     TEXT,
  -- 输错次数，超过上限就作废，避免六位数字被暴力穷举
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_email_verifications_email ON email_verifications(email, created_at);
CREATE INDEX IF NOT EXISTS ix_email_verifications_ip ON email_verifications(ip_hash, created_at);

-- ---------------------------------------------------------------- 登录失败记录
--
-- 登录接口如果完全不限流，密码就等于交给脚本去猜。这里按邮箱和来源 IP
-- 各留一份失败流水：同一邮箱连续失败超过阈值就冷却一段时间，成功登录后清掉。
-- 只存 IP 的哈希，不留原始地址。
CREATE TABLE IF NOT EXISTS login_attempts (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  ip_hash    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX IF NOT EXISTS ix_login_attempts_ip ON login_attempts(ip_hash, created_at);

-- ---------------------------------------------------------------- 接口用量
--
-- OCR 与 AI 接口每调一次都要付服务商的钱，而积分是在「入账」时才扣，
-- 识别本身不限次。这里按用户和动作记调用流水，一小时超过上限就拒绝，
-- 表里不留长期历史。
CREATE TABLE IF NOT EXISTS api_usage (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  action     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_api_usage_user ON api_usage(user_id, action, created_at);

-- ---------------------------------------------------------------- 付费意向
--
-- 支付通道还没接完时，Pro 的购买入口改成「留邮箱，开通后通知」。
-- 同一个邮箱对同一个套餐只留一行，重复提交不会堆数据。
CREATE TABLE IF NOT EXISTS plan_interest (
  id          TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  plan_code   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  -- 开通后发过通知就写上时间，避免同一个人收到第二封
  notified_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_plan_interest_email_plan ON plan_interest(email, plan_code);

-- ---------------------------------------------------------------- 邮件提醒流水
--
-- 「本月发现」邮件每月最多一封：定时任务每天跑，靠这张表去重，
-- 而不是靠定时器只跑一次——cron 重试或人工补发都不会让用户收到第二封。
CREATE TABLE IF NOT EXISTS digest_logs (
  user_id  TEXT NOT NULL,
  month    TEXT NOT NULL,
  kind     TEXT NOT NULL DEFAULT 'findings',
  sent_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, month, kind)
);
