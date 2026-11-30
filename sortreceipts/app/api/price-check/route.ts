import { NextRequest, NextResponse } from "next/server";

import { workerBaseUrl } from "@/lib/api";

/**
 * 免费比价的转发层。
 *
 * 浏览器不直连 Worker 的两个理由：
 *   1. 后端地址不必出现在前端代码里；
 *   2. 页面语言由这里显式转成 Accept-Language，后端报错才会跟着页面语言走，
 *      而不是跟着浏览器系统语言走。
 *
 * 两张图各 10MB，留一点 multipart 开销，超过 22MB 直接拒掉。
 */
const MAX_BODY_BYTES = 22 * 1024 * 1024;
/** 后端两张图并行识别，通常 15–40 秒；留足余量，但不能无限等 */
const UPSTREAM_TIMEOUT_MS = 115_000;

export async function POST(req: NextRequest) {
  const length = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    return NextResponse.json(
      { detail: "图片太大，请压缩后再上传" },
      { status: 413 }
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ detail: "上传的数据不合法" }, { status: 400 });
  }

  // 用 X-Page-Locale 而不是 X-Locale：middleware 会把后者改写为站点根语言，
  // API 路径上读不到页面自己选的语言。
  const locale = req.headers.get("x-page-locale") === "zh" ? "zh" : "en";
  const turnstile = (req.headers.get("x-turnstile-token") ?? "").trim();
  // 把真实访客 IP 带给 Worker：否则 Worker 看到的都是 Next 这一层的出口 IP，
  // 所有用户会共用「同一 IP 每天 3 次」的额度。CF-Connecting-IP 在 Cloudflare
  // 入站时由边缘写入，客户端伪造不了；同 zone 的子请求可以继续传递。
  const clientIp = (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0] ??
    ""
  ).trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const resp = await fetch(`${workerBaseUrl()}/api/public/price-check`, {
      method: "POST",
      headers: {
        "Accept-Language": locale,
        ...(turnstile ? { "X-Turnstile-Token": turnstile } : {}),
        ...(clientIp ? { "CF-Connecting-IP": clientIp, "X-Real-IP": clientIp } : {}),
      },
      body: form,
      signal: controller.signal,
    });

    const text = await resp.text();
    return new NextResponse(text, {
      status: resp.status,
      headers: { "Content-Type": resp.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return NextResponse.json(
      {
        detail:
          locale === "zh"
            ? "对比超时了，请稍后再试"
            : "The comparison timed out. Please try again in a moment.",
      },
      { status: 504 }
    );
  } finally {
    clearTimeout(timer);
  }
}
