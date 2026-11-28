/** 当前用户信息与积分额度。 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { getBalance, usedThisMonth, COST_AI_ANALYSIS, COST_INVOICE_OCR } from "../lib/points";
import { badRequest } from "../lib/http";
import { daysUntil, effectivePlanCode, getPlan } from "../lib/plans";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

router.get("/me", async (c) => {
  const u = c.get("user");
  return c.json({
    id: u.id,
    openid: u.openid,
    unionid: u.unionid,
    // 会员页要用它预填「开通后通知」的邮箱，之前漏了这个字段，
    // 前端只能拿到 undefined，输入框一直是空的。
    email: u.email,
    phone: u.phone,
    nickname: u.nickname,
    avatar_url: u.avatar_url,
    plan_code: u.plan_code,
    created_at: u.created_at,
    plan_expires_at: u.plan_expires_at,
    // 前端据此决定工作台里显示绑定表单还是客户列表；不做路由级阻断
    role: u.role ?? "owner",
    // 邮件提醒开关。退订链接只会写 1，没有反向入口，所以会员页要读它才能显示真实状态。
    email_opt_out: u.email_opt_out ?? 0,
  });
});

/**
 * 更新个人资料（昵称/头像）。
 *
 * H5 的「编辑资料」页依赖它。没有这个接口时前端只能抛错，
 * 所以宁可补一个简单实现，也不要把功能砍掉。
 */
router.patch("/me", async (c) => {
  const u = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));

  const nickname = body?.nickname === undefined ? undefined : String(body.nickname).trim().slice(0, 40);
  const avatar = body?.avatar_url === undefined ? undefined : String(body.avatar_url).slice(0, 500);
  // 退订的反向操作。邮件底部只能关，页面上的开关要能重新打开。
  const optOut = body?.email_opt_out === undefined ? undefined : Number(body.email_opt_out) ? 1 : 0;

  const sets: string[] = [];
  const args: unknown[] = [];
  if (nickname !== undefined) {
    if (!nickname) throw badRequest("昵称不能为空");
    sets.push("nickname = ?");
    args.push(nickname);
  }
  if (avatar !== undefined) {
    sets.push("avatar_url = ?");
    args.push(avatar || null);
  }
  if (optOut !== undefined) {
    sets.push("email_opt_out = ?");
    args.push(optOut);
  }
  if (sets.length === 0) throw badRequest("没有要更新的字段");

  await c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...args, u.id)
    .run();

  const fresh = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(u.id)
    .first<UserRow>();
  return c.json({
    id: fresh!.id,
    nickname: fresh!.nickname,
    avatar_url: fresh!.avatar_url,
    email_opt_out: fresh!.email_opt_out ?? 0,
  });
});

router.get("/me/quota", async (c) => {
  const u = c.get("user");
  const db = c.env.DB;

  // 按到期时间惰性判定有效套餐——不依赖定时任务降级，调度挂了也不会算错
  const effectiveCode = effectivePlanCode(u.plan_code, u.plan_expires_at);
  const plan = getPlan(effectiveCode);
  const [balance, used] = await Promise.all([getBalance(db, u.id), usedThisMonth(db, u.id)]);

  return c.json({
    plan_code: plan.code,
    plan_name: plan.name,
    points_balance: balance,
    points_used_this_month: used,
    points_per_month: plan.pointsGrant,
    points_cost_ocr: COST_INVOICE_OCR,
    points_cost_ai: COST_AI_ANALYSIS,
    can_export: plan.canExport,
    plan_expires_at: u.plan_expires_at,
    plan_days_left: daysUntil(u.plan_expires_at),
    plan_expired: u.plan_code !== plan.code,
    purchased_plan_code: u.plan_code,
  });
});

export default router;
