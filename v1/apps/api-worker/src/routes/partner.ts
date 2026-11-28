/**
 * 合作会计认领邀请码。
 *
 * 会计就是普通账号，认领只是把 partners.user_id 指向自己、把 users.role 改成
 * accountant。用邀请链接而不是后台人工核对，是因为核对意味着每个会计都要
 * 等我们回一次消息，而这一步本来就该是自助的。
 *
 * 校验的三条边界：码存在且在用、没被别人认领、邮箱与预留值一致（预留为空则跳过）。
 * 「码不存在」和「码已停用」统一回 404，避免有人拿码去试探哪些会计在合作。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { ApiError, badRequest, forbidden, notFound, serverError } from "../lib/http";
import { normalizePartnerCode } from "../lib/partners";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

interface PartnerLookup {
  code: string;
  name: string;
  email: string | null;
  user_id: string | null;
  status: string;
}

router.post("/partner/claim", async (c) => {
  const u = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const code = normalizePartnerCode(body?.code);
  if (!code) throw badRequest("邀请码不合法");

  const partner = await c.env.DB.prepare(
    "SELECT code, name, email, user_id, status FROM partners WHERE code = ?"
  )
    .bind(code)
    .first<PartnerLookup>();

  if (!partner || partner.status !== "active") throw notFound("Partner not found");
  if (partner.user_id && partner.user_id !== u.id) {
    throw new ApiError(409, "该邀请码已被其他账号绑定");
  }

  // 预留在后台创建合作方时填写。留空表示不校验，避免会计换邮箱后绑不上。
  const reserved = (partner.email ?? "").trim().toLowerCase();
  const mine = (u.email ?? "").trim().toLowerCase();
  if (reserved && reserved !== mine) {
    throw forbidden("账号邮箱与该合作方预留的邮箱不一致");
  }

  if (partner.user_id !== u.id) {
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE partners SET user_id = ? WHERE code = ?").bind(u.id, code),
        c.env.DB.prepare("UPDATE users SET role = 'accountant' WHERE id = ?").bind(u.id),
      ]);
    } catch (e) {
      // 并发认领会撞 partners.user_id 的唯一索引。重新读一次：
      // 确实是别人就先到先得回 409，否则是真的写失败了，不能误报成冲突。
      console.error("[partner] 认领失败:", code, e);
      const fresh = await c.env.DB.prepare("SELECT user_id FROM partners WHERE code = ?")
        .bind(code)
        .first<{ user_id: string | null }>();
      if (fresh?.user_id && fresh.user_id !== u.id) {
        throw new ApiError(409, "该邀请码已被其他账号绑定");
      }
      throw serverError("绑定失败，请稍后重试");
    }
  } else if ((u.role ?? "owner") !== "accountant") {
    // 已绑定但角色没写上（历史数据），补一次
    await c.env.DB.prepare("UPDATE users SET role = 'accountant' WHERE id = ?").bind(u.id).run();
  }

  return c.json({ code: partner.code, name: partner.name, claimed: true });
});

export default router;
