/**
 * 主动外发邮件（运营邮件）。
 *
 * 走 Cloudflare 的 `send_email` 绑定，不经 Resend：验证码是事务邮件，
 * 冷邮件是营销邮件。两条线分开，一边被投诉才不会把另一边拖进垃圾箱。
 *
 * 绑定只暴露 API，没有 SMTP，所以这里自己拼 MIME 并交给 EmailMessage。
 */

import { EmailMessage } from "cloudflare:email";

import type { Env } from "../env";
import { serverError } from "./http";
import { buildMime, type OutboundMail } from "./mime";

export async function sendOutboundMail(env: Env, mail: OutboundMail): Promise<void> {
  const binding = env.SEND_EMAIL;
  const from = env.MAIL_FROM;

  if (!binding || !from) {
    throw serverError("外发通道未配置：请先启用 Cloudflare Email Sending 并设置 MAIL_FROM");
  }

  try {
    await binding.send(new EmailMessage(from, mail.to, buildMime(from, mail)));
  } catch (e) {
    // 常见原因：发件地址不在 allowed_sender_addresses、域名没 onboard、
    // 当日配额用尽。把原始错误留在日志里，接口只回一句人话。
    console.error("[mail] 外发失败:", e);
    throw serverError("邮件发送失败，请查看 Worker 日志");
  }
}
