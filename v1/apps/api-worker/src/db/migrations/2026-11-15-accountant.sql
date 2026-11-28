-- 2026-11-15 会计渠道：账号角色 + 合作方认领
--
-- 背景：partners 表原来只回答「这个码带来了几个注册」，会计本人没有账号，
-- 每看一次客户数据都要让老板发一次链接。要让会计自己登录看名下客户，缺两样：
--   1. users.role 区分「老板」与「会计」——共用现有注册/登录/JWT，不建第二套账号；
--   2. partners.user_id 记录认领后的账号，partners.email 是认领时校验的预留邮箱。
--
-- 绑定靠邀请链接 /partner/join?code=XXXX，认领成功后写 user_id 并把 role 改成 accountant。
-- 客户的套餐不受影响：会计的 plan_code 保持 free，也不消耗配额。
--
-- 执行方式：
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner'"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE partners ADD COLUMN email TEXT"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "ALTER TABLE partners ADD COLUMN user_id TEXT"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "CREATE UNIQUE INDEX IF NOT EXISTS ix_partners_user ON partners(user_id)"
--   npx -y wrangler@3.114.0 d1 execute piaoxiaozhu --remote --command "CREATE INDEX IF NOT EXISTS ix_users_role ON users(role)"
-- 若 ALTER 报 duplicate column，说明这条已执行过，跳过即可。
--
-- 存量行不需要回填：role 默认 owner，partners 的 email/user_id 都是 NULL。

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner';

ALTER TABLE partners ADD COLUMN email TEXT;
ALTER TABLE partners ADD COLUMN user_id TEXT;

-- 一个账号最多认领一个合作方。SQLite/D1 的唯一索引允许多个 NULL，
-- 未认领的行彼此不冲突。
CREATE UNIQUE INDEX IF NOT EXISTS ix_partners_user ON partners(user_id);
CREATE INDEX IF NOT EXISTS ix_users_role ON users(role);
