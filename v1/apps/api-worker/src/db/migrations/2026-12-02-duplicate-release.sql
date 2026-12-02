-- 2026-12-02 查重人工放行（不是重复）
--
-- 重复标记仍保留（duplicate_of / duplicate_match）用于追溯；
-- duplicate_released_at 非空表示用户已人工放行，不再算重复、不再进复核队列与异常清单。
--
-- 执行方式：
--   npx wrangler d1 execute piaoxiaozhu --remote --file=src/db/migrations/2026-12-02-duplicate-release.sql
-- 若报 duplicate column，说明已执行过，跳过即可。

ALTER TABLE invoice_records ADD COLUMN duplicate_released_at TEXT;
