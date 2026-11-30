/**
 * 按用户 + 动作的窗口限流。
 *
 * 为什么需要它：OCR 与 AI 接口每调一次都在花钱，而积分只在「入账」时扣。
 * 识别一次不保存，用户不会被扣分，却已经让服务商烧掉一次调用。
 * 没有这一层，一个正常账号就能把预算刷穿。
 *
 * 实现故意做得简单：D1 存一条调用流水，按窗口计数。
 * 不引 Redis 之类的组件——单体 Worker 加一张表已经够用，
 * 多一个依赖就多一个故障点。
 */
import { tooManyRequests } from "./http";

/** 超过这个时长的不再计入窗口，也顺手从表里删掉 */
const RETENTION_SECONDS = 86_400;

/**
 * 把 IP 之类的标识哈希后再写库。
 *
 * `api_usage.user_id` 是普通 TEXT，匿名接口可以用哈希 IP 占这一列。
 * 不存明文 IP：这张表只用来计数，没有还原来源的需求。
 */
export async function hashRateKey(value: string, secret = ""): Promise<string> {
  const bytes = new TextEncoder().encode(`${secret}\u0000${value}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 计数并登记一次调用，返回窗口内剩余次数。
 *
 * 调用发生在业务逻辑之前：超限的请求不应产生任何外部开销。
 * 失败（比如下游超时）也照算一次，因为钱已经花了。
 */
export async function assertWindowLimit(
  db: D1Database,
  userId: string,
  action: string,
  limit: number,
  windowSeconds: number,
  message: string
): Promise<number> {
  const now = Date.now();
  const since = new Date(now - windowSeconds * 1000).toISOString();

  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM api_usage WHERE user_id = ? AND action = ? AND created_at >= ?")
    .bind(userId, action, since)
    .first<{ n: number }>();
  const used = Number(row?.n ?? 0);
  if (used >= limit) throw tooManyRequests(message);

  await db
    .prepare("INSERT INTO api_usage (id, user_id, action, created_at) VALUES (?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, action, new Date(now).toISOString())
    .run();

  // 大约每 30 次清理一次一天前的流水。每次调用都删一遍要多一次写，
  // 这张表的规模不值得那个成本。
  if (Math.random() < 0.03) {
    const retention = Math.max(RETENTION_SECONDS, windowSeconds);
    const cutoff = new Date(now - retention * 1000).toISOString();
    await db.prepare("DELETE FROM api_usage WHERE created_at < ?").bind(cutoff).run();
  }

  return Math.max(0, limit - used - 1);
}

/** 登录用户的小时级限流，保留原有调用点 */
export async function assertHourlyLimit(
  db: D1Database,
  userId: string,
  action: string,
  limit: number,
  message: string
): Promise<void> {
  await assertWindowLimit(db, userId, action, limit, 3_600, message);
}
