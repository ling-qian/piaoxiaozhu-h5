/**
 * 公开比价接口：两张账单，不登录，不落库。
 *
 * ## 为什么要有闸门
 *
 * 每次请求会跑两次视觉识别，是真金白银。免费钩子可以开放，
 * 但不能让公网随便刷：
 *   1. Turnstile（配置了 secret 就校验，没配时跳过而不是拒绝服务）
 *   2. 同一 IP 24 小时 3 次
 *   3. 单张图 10MB
 *
 * ## 隐私
 *
 * 图片经 COS 临时中转给视觉模型，识别一结束就删；结果只放在响应里。
 * 不写 invoice_records，也不留 raw_text。
 */

import { Hono } from "hono";
import type { Context } from "hono";

import type { Env } from "../env";
import { ApiError, badRequest } from "../lib/http";
import { getLocale } from "../lib/locale";
import { cosDeleteObject } from "../lib/cos";
import { imageUrlForVision } from "../lib/ocr";
import { recognizeBillViaLLM, type BillCallResult } from "../lib/ocr-bill";
import { comparePriceCheck } from "../lib/price-check";
import { normalizeMerchantName } from "../lib/price-history";
import { assertWindowLimit, hashRateKey } from "../lib/rate-limit";
import { assertHuman } from "../lib/turnstile";

const router = new Hono<{ Bindings: Env }>();

/** 公开接口的单图上限。比登录后的 15MB 更严，两张图同时进内存要留余量 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** 同一 IP 每天可用的免费对比次数 */
const DAILY_LIMIT = 3;
const DAY_SECONDS = 86_400;

type FailedBill = Extract<BillCallResult, { ok: false }>;
type OkBill = Extract<BillCallResult, { ok: true }>;

function clientIp(c: Context): string {
  // CF-Connecting-IP 由 Cloudflare 写入，直接访问时无法伪造。
  // Next 代理转发时同一 zone 的 Worker 子请求可以把它带过来；
  // 若跨 zone 被覆盖成 Worker 出口 IP，则用代理写的 X-Real-IP 兜底。
  return (
    c.req.header("cf-connecting-ip")?.trim() ||
    c.req.header("x-real-ip")?.trim() ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function assertImage(value: string | File | null, label: string, isEn: boolean): File {
  if (!(value instanceof File)) {
    throw badRequest(
      isEn ? `Please upload the ${label} image` : `请上传${label}图片`
    );
  }
  if (!value.type.startsWith("image/")) {
    throw badRequest(
      isEn ? `The ${label} file is not an image` : `${label}不是图片文件`
    );
  }
  if (value.size <= 0) {
    throw badRequest(isEn ? `The ${label} image is empty` : `${label}图片内容为空`);
  }
  if (value.size > MAX_IMAGE_BYTES) {
    throw badRequest(
      isEn
        ? `The ${label} image exceeds ${MAX_IMAGE_BYTES / 1024 / 1024}MB`
        : `${label}图片超过 ${MAX_IMAGE_BYTES / 1024 / 1024}MB`
    );
  }
  return value;
}

function billError(
  label: string,
  res: FailedBill,
  cosFailed: boolean,
  isEn: boolean
): ApiError {
  const status = res.failure === "timeout" || res.failure === "no_service" ? 503 : 502;
  // 临时中转失败时，视觉服务商常把内联图片直接 429 掉。
  // 对用户只说「图片处理失败，请重试」，不把这一层技术细节丢给他。
  const hint = cosFailed
    ? isEn
      ? " (image preprocessing failed, please retry)"
      : "（图片预处理失败，请重试）"
    : "";
  return new ApiError(status, `${label}${res.message}${hint}`);
}

/** 币种只做最常见的别名归一，未知值原样保留，前端按符号表兜底 */
function normalizeCurrency(raw: string | null): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  const upper = value.toUpperCase();
  if (upper === "RMB" || value === "人民币") return "CNY";
  if (upper === "US$" || value === "美元") return "USD";
  return upper.slice(0, 8);
}

/** 模型给的是 YYYY-MM-DD；格式不对就不比较，免得把噪声当结论 */
function validDate(raw: string | null): string | null {
  const value = (raw ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** 识别结束时删除 COS 上的临时图，删不掉也不影响已经拿到的结果 */
async function deleteTempUploads(env: Env, uploads: { key?: string }[]): Promise<void> {
  const keys = uploads
    .map((upload) => upload.key)
    .filter((key): key is string => Boolean(key));
  const { COS_BUCKET_NAME, COS_REGION, COS_SECRET_ID, COS_SECRET_KEY } = env;
  if (keys.length === 0 || !COS_BUCKET_NAME || !COS_REGION || !COS_SECRET_ID || !COS_SECRET_KEY) {
    return;
  }

  await Promise.allSettled(
    keys.map((key) =>
      cosDeleteObject({
        bucket: COS_BUCKET_NAME,
        region: COS_REGION,
        secretId: COS_SECRET_ID,
        secretKey: COS_SECRET_KEY,
        key,
      })
    )
  );
}

/** 把两张账单的供应商、币种、日期放在一起检查，给出可读的提示 */
function collectWarnings(
  previous: OkBill,
  current: OkBill,
  matched: number,
  isEn: boolean
): string[] {
  const warnings: string[] = [];
  const add = (message: string) => {
    if (message && !warnings.includes(message)) warnings.push(message);
  };

  if (previous.data.warning) add(previous.data.warning);
  if (current.data.warning) add(current.data.warning);

  if (!previous.data.isBill) {
    add(
      isEn
        ? "The first image looks like a single receipt rather than a statement; fewer items may be compared."
        : "第一张图看起来是单张小票而不是月结单，可比较的商品可能较少。"
    );
  }
  if (!current.data.isBill) {
    add(
      isEn
        ? "The second image looks like a single receipt rather than a statement; fewer items may be compared."
        : "第二张图看起来是单张小票而不是月结单，可比较的商品可能较少。"
    );
  }

  const previousSupplier = normalizeMerchantName(previous.data.supplierName);
  const currentSupplier = normalizeMerchantName(current.data.supplierName);
  if (previousSupplier && currentSupplier && previousSupplier !== currentSupplier) {
    add(
      isEn
        ? "The two images show different supplier names. Please confirm they are the same vendor."
        : "两张账单的供应商名称不一致，请确认是同一家供应商。"
    );
  }

  const previousCurrency = normalizeCurrency(previous.data.currency);
  const currentCurrency = normalizeCurrency(current.data.currency);
  if (previousCurrency && currentCurrency && previousCurrency !== currentCurrency) {
    add(
      isEn
        ? "The two bills use different currencies, so the comparison is not meaningful."
        : "两张账单的币种不同，金额对比没有意义。"
    );
  }

  const previousEnd = validDate(previous.data.periodEnd);
  const currentEnd = validDate(current.data.periodEnd);
  if (previousEnd && currentEnd && previousEnd > currentEnd) {
    add(
      isEn
        ? "The bill marked as “previous” has a later date than the “current” one. Check the upload order."
        : "标记为「上次」的账单日期反而更晚，请确认两张图的上传顺序。"
    );
  }

  if (matched === 0) {
    add(
      isEn
        ? "No product names matched between the two bills. They may be from different suppliers, or the item names are written differently."
        : "两张账单里没有同名商品，可能不是同一家供应商，或商品名写法不同。"
    );
  }

  return warnings;
}

router.post("/public/price-check", async (c) => {
  const locale = getLocale(c);
  const isEn = locale === "en";
  const ip = clientIp(c);

  if (!(c.req.header("content-type") ?? "").includes("multipart/form-data")) {
    throw badRequest(
      isEn ? "Please upload the two bill images as multipart form data" : "请用 multipart 表单上传两张账单图片"
    );
  }

  // 人机验证放在读 body 之前：脚本连图片都不用传就会被挡下。
  // 没配置 secret 时跳过，而不是让整个公开页面不可用。
  if (c.env.TURNSTILE_SECRET_KEY) {
    await assertHuman(
      c.env,
      c.req.header("x-turnstile-token"),
      ip === "unknown" ? undefined : ip,
      locale
    );
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw badRequest(isEn ? "The uploaded form data is invalid" : "上传的表单数据不合法");
  }

  const previous = assertImage(form.get("previous"), isEn ? "previous bill" : "上次账单", isEn);
  const current = assertImage(form.get("current"), isEn ? "current bill" : "本次账单", isEn);

  // 校验通过后再计数：选错文件不该消耗当天次数。
  // 但 OCR 失败照算一次——模型调用已经发生，钱已经花了。
  const ipKey = await hashRateKey(ip, c.env.JWT_SECRET);
  const remaining = await assertWindowLimit(
    c.env.DB,
    ipKey,
    "price_check_public",
    DAILY_LIMIT,
    DAY_SECONDS,
    isEn
      ? "Today's free checks are used up. Please try again tomorrow."
      : "今天的免费对比次数用完了，请明天再来"
  );

  const uploads: { key?: string }[] = [];
  try {
    // 先上传到 COS 临时目录，再把签名地址交给视觉模型；
    // 内联 base64 会被服务商网关按 429 拒掉（详见 lib/cos.ts）。
    const previousUpload = await imageUrlForVision(await previous.arrayBuffer(), c.env);
    uploads.push(previousUpload);
    const currentUpload = await imageUrlForVision(await current.arrayBuffer(), c.env);
    uploads.push(currentUpload);

    // 两张图并行识别：串行时一张升级到强模型就要 30 秒以上，
    // 两张叠加会让用户以为页面卡死。
    const [previousResult, currentResult] = await Promise.all([
      recognizeBillViaLLM(previousUpload.url, c.env, locale),
      recognizeBillViaLLM(currentUpload.url, c.env, locale),
    ]);

    if (!previousResult.ok) {
      throw billError(isEn ? "Previous bill: " : "上次账单：", previousResult, previousUpload.cosFailed, isEn);
    }
    if (!currentResult.ok) {
      throw billError(isEn ? "Current bill: " : "本次账单：", currentResult, currentUpload.cosFailed, isEn);
    }

    if (previousResult.data.lines.length === 0) {
      throw badRequest(
        isEn
          ? "No line items were read from the previous bill. Try a clearer photo."
          : "上次账单没有识别出商品行，请换一张更清晰的照片"
      );
    }
    if (currentResult.data.lines.length === 0) {
      throw badRequest(
        isEn
          ? "No line items were read from the current bill. Try a clearer photo."
          : "本次账单没有识别出商品行，请换一张更清晰的照片"
      );
    }

    const comparison = comparePriceCheck(
      { lines: previousResult.data.lines },
      { lines: currentResult.data.lines }
    );

    return c.json({
      supplier_name: currentResult.data.supplierName ?? previousResult.data.supplierName,
      currency:
        normalizeCurrency(currentResult.data.currency) ??
        normalizeCurrency(previousResult.data.currency),
      previous: {
        supplier_name: previousResult.data.supplierName,
        period_start: previousResult.data.periodStart,
        period_end: previousResult.data.periodEnd,
        total_amount: previousResult.data.totalAmount,
      },
      current: {
        supplier_name: currentResult.data.supplierName,
        period_start: currentResult.data.periodStart,
        period_end: currentResult.data.periodEnd,
        total_amount: currentResult.data.totalAmount,
      },
      summary: comparison.summary,
      average_increase_pct: comparison.average_increase_pct,
      average_decrease_pct: comparison.average_decrease_pct,
      increases: comparison.increases,
      decreases: comparison.decreases,
      warnings: collectWarnings(previousResult, currentResult, comparison.summary.matched, isEn),
      // 前端可以显示「今天还剩几次」，让免费额度变成可感知的稀缺资源
      remaining,
    });
  } finally {
    await deleteTempUploads(c.env, uploads);
  }
});

export default router;
