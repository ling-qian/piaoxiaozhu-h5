import { NextRequest, NextResponse } from "next/server";

import { workerBaseUrl } from "@/lib/api";

/**
 * 客户免登录上传的转发层。
 *
 * 浏览器不直连 Worker：后端地址不暴露；语言与真实访客 IP 由这一层显式带上，
 * Worker 才能按页面语言报错、按来源限流。
 */
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 100_000;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const length = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    return NextResponse.json({ detail: "文件太大，请压缩后再上传" }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ detail: "上传的数据不合法" }, { status: 400 });
  }

  const { token } = await params;
  const locale = req.headers.get("x-page-locale") === "zh" ? "zh" : "en";
  const clientIp = (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0] ??
    ""
  ).trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const resp = await fetch(
      `${workerBaseUrl()}/api/public/intake/${encodeURIComponent(token)}/upload`,
      {
        method: "POST",
        headers: {
          "Accept-Language": locale,
          ...(clientIp ? { "CF-Connecting-IP": clientIp, "X-Real-IP": clientIp } : {}),
        },
        body: form,
        signal: controller.signal,
      }
    );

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
            ? "上传超时了，请稍后再试"
            : "The upload timed out. Please try again in a moment.",
      },
      { status: 504 }
    );
  } finally {
    clearTimeout(timer);
  }
}
