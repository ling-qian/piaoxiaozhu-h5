/**
 * 纯文本邮件的 MIME 拼装。
 *
 * 单独一个文件、不 import 任何 Cloudflare API：这样测试可以直接断言
 * 头部和 CRLF 分隔符，不用在 Node 里模拟 `cloudflare:email`。
 */

export interface OutboundMail {
  to: string;
  subject: string;
  text: string;
  /** 回信地址。冷邮件必须设成 support@，否则回信散落在发件邮箱里 */
  replyTo?: string;
}

/** 头部不允许出现换行：否则 `\nBcc: ...` 会被拼成额外的头 */
function headerSafe(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/**
 * 拼一封纯文本邮件（RFC 5322）。
 *
 * 不引 mimetext 之类的库：正文是纯文本，为了一个 Content-Type 头
 * 多加一个依赖不划算。邮件协议要求 CRLF，这里统一转换。
 */
export function buildMime(from: string, mail: OutboundMail, now = new Date()): string {
  const domain = from.split("@")[1] ?? "localhost";
  const headers = [
    `From: ${headerSafe(from)}`,
    `To: ${headerSafe(mail.to)}`,
    `Subject: ${headerSafe(mail.subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    ...(mail.replyTo ? [`Reply-To: ${headerSafe(mail.replyTo)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  const body = mail.text.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}
