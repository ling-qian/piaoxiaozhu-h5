/**
 * 公开比价路由。
 *
 * 比价算法本身在 `lib/price-check.test.ts` 测过，这里只验证路由的边界：
 * 图片校验、人机验证、IP 日限流、失败映射，以及临时图片有没有清掉。
 */

import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../env";
import { ApiError, errorHandler } from "../lib/http";

vi.mock("../lib/ocr", () => ({ imageUrlForVision: vi.fn() }));
vi.mock("../lib/ocr-bill", () => ({ recognizeBillViaLLM: vi.fn() }));
vi.mock("../lib/cos", () => ({ cosDeleteObject: vi.fn() }));
vi.mock("../lib/rate-limit", () => ({
  assertWindowLimit: vi.fn(),
  hashRateKey: vi.fn(),
}));
vi.mock("../lib/turnstile", () => ({ assertHuman: vi.fn() }));

import { cosDeleteObject } from "../lib/cos";
import { imageUrlForVision } from "../lib/ocr";
import { recognizeBillViaLLM } from "../lib/ocr-bill";
import { assertWindowLimit, hashRateKey } from "../lib/rate-limit";
import { assertHuman } from "../lib/turnstile";
import publicPriceCheckRoutes from "./public-price-check";

// ──────────────────────────────────────────── 内存应用与 env

const ENV = {
  DB: {} as D1Database,
  JWT_SECRET: "test-secret",
  JWT_ALGORITHM: "HS256",
  APP_ENV: "test",
  LLM_BASE_URL: "https://example.com/v1",
  LLM_MODEL_NAME: "agnes-3.0-flash",
  COS_BUCKET_NAME: "bucket",
  COS_REGION: "ap-shanghai",
  COS_SECRET_ID: "id",
  COS_SECRET_KEY: "key",
} as Env;

function makeApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/", publicPriceCheckRoutes);
  app.onError(errorHandler);
  return app;
}

function imageFile(name = "bill.jpg", type = "image/jpeg", bytes = new Uint8Array([1, 2, 3])) {
  return new File([bytes], name, { type });
}

function form(previous: File = imageFile(), current: File = imageFile("bill2.jpg")) {
  const body = new FormData();
  body.append("previous", previous);
  body.append("current", current);
  return body;
}

function post(body: BodyInit, opts: { headers?: Record<string, string>; env?: Env } = {}) {
  return makeApp().request(
    "/public/price-check",
    {
      method: "POST",
      body,
      headers: { "Accept-Language": "zh-CN", ...opts.headers },
    },
    opts.env ?? ENV
  );
}

/** 识别成功的最小账单，用例按需覆盖 */
function bill(overrides: Record<string, unknown> = {}) {
  return {
    supplierName: "Fresh Farm",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-31",
    currency: "USD",
    totalAmount: 60,
    taxAmount: 0,
    lines: [
      {
        lineNo: 1,
        description: "鸡蛋 30枚",
        amount: 60,
        quantity: 30,
        unit: "枚",
        unitPrice: 2,
        taxAmount: null,
        date: null,
        categoryCode: null,
        categoryL1: null,
        categoryL2: null,
        confidence: null,
      },
    ],
    rawText: "鸡蛋 30枚 60.00",
    isBill: true,
    warning: null,
    ...overrides,
  };
}

function ok(data = bill()) {
  return { ok: true, data } as never;
}

beforeEach(() => {
  vi.mocked(assertWindowLimit).mockReset().mockResolvedValue(2);
  vi.mocked(hashRateKey).mockReset().mockResolvedValue("ip-hash");
  vi.mocked(assertHuman).mockReset().mockResolvedValue(undefined);
  vi.mocked(imageUrlForVision)
    .mockReset()
    .mockResolvedValueOnce({ url: "https://cos/previous.jpg", cosFailed: false, key: "ocr-tmp/previous.jpg" })
    .mockResolvedValueOnce({ url: "https://cos/current.jpg", cosFailed: false, key: "ocr-tmp/current.jpg" });
  vi.mocked(recognizeBillViaLLM).mockReset().mockResolvedValue(ok());
  vi.mocked(cosDeleteObject).mockReset().mockResolvedValue(undefined);
});

// ──────────────────────────────────────────── 参数与人机验证

describe("POST /public/price-check — 入口校验", () => {
  it("缺少文件返回 400，且不消耗当天次数", async () => {
    const body = new FormData();
    body.append("previous", imageFile());

    const res = await post(body);

    expect(res.status).toBe(400);
    expect(((await res.json()) as any).detail).toContain("本次账单");
    expect(assertWindowLimit).not.toHaveBeenCalled();
  });

  it("非图片类型返回 400", async () => {
    const res = await post(form(imageFile("bill.pdf", "application/pdf")));

    expect(res.status).toBe(400);
    expect(((await res.json()) as any).detail).toContain("不是图片");
    expect(recognizeBillViaLLM).not.toHaveBeenCalled();
  });

  it("单张超过 10MB 返回 400", async () => {
    const big = imageFile("big.jpg", "image/jpeg", new Uint8Array(10 * 1024 * 1024 + 1));
    const res = await post(form(big));

    expect(res.status).toBe(400);
    expect(((await res.json()) as any).detail).toContain("10MB");
  });

  it("配置了 Turnstile 就校验，并把 IP 一同传给 Cloudflare", async () => {
    const env = { ...ENV, TURNSTILE_SECRET_KEY: "secret" } as Env;
    const res = await post(form(), {
      env,
      headers: { "CF-Connecting-IP": "203.0.113.7", "X-Turnstile-Token": "token-1" },
    });

    expect(res.status).toBe(200);
    expect(assertHuman).toHaveBeenCalledWith(env, "token-1", "203.0.113.7", "zh");
  });

  it("没配置 Turnstile 时跳过，不要求 token", async () => {
    const res = await post(form());

    expect(res.status).toBe(200);
    expect(assertHuman).not.toHaveBeenCalled();
  });
});

// ──────────────────────────────────────────── 限流与成功路径

describe("POST /public/price-check — 限流与比对", () => {
  it("按 IP 哈希做 24 小时 3 次的限流", async () => {
    await post(form(), { headers: { "CF-Connecting-IP": "203.0.113.7" } });

    expect(hashRateKey).toHaveBeenCalledWith("203.0.113.7", "test-secret");
    const [, ipKey, action, limit, windowSeconds] = vi.mocked(assertWindowLimit).mock.calls[0]!;
    expect(ipKey).toBe("ip-hash");
    expect(action).toBe("price_check_public");
    expect(limit).toBe(3);
    expect(windowSeconds).toBe(86_400);
  });

  it("超过次数返回 429，不再调用识别", async () => {
    vi.mocked(assertWindowLimit).mockRejectedValue(new ApiError(429, "今天次数用完了"));

    const res = await post(form());

    expect(res.status).toBe(429);
    expect(recognizeBillViaLLM).not.toHaveBeenCalled();
  });

  it("返回涨价/降价与剩余次数，并删除两张临时图", async () => {
    vi.mocked(recognizeBillViaLLM)
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(
        ok(
          bill({
            totalAmount: 66,
            lines: [
              {
                ...(bill().lines as any)[0],
                amount: 66,
              },
            ],
          })
        )
      );

    const res = await post(form());

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.summary).toMatchObject({ matched: 1, increased: 1, decreased: 0 });
    expect(data.average_increase_pct).toBe(10);
    expect(data.increases[0]).toMatchObject({
      item_name: "鸡蛋 30枚",
      basis: "unit_price",
      previous_price: 2,
      current_price: 2.2,
      change_pct: 10,
    });
    expect(data.remaining).toBe(2);

    expect(cosDeleteObject).toHaveBeenCalledTimes(2);
    const keys = vi.mocked(cosDeleteObject).mock.calls.map(([opts]) => opts.key);
    expect(keys).toEqual(["ocr-tmp/previous.jpg", "ocr-tmp/current.jpg"]);
  });

  it("识别失败映射成 502/503，仍然清理临时图", async () => {
    vi.mocked(recognizeBillViaLLM)
      .mockResolvedValueOnce({ ok: false, failure: "timeout", message: "识别超时" } as never)
      .mockResolvedValueOnce(ok());

    const res = await post(form());

    expect(res.status).toBe(503);
    expect(((await res.json()) as any).detail).toContain("上次账单");
    expect(cosDeleteObject).toHaveBeenCalledTimes(2);
  });

  it("一张账单一行都没读出来时返回 400，并说明是哪一张", async () => {
    vi.mocked(recognizeBillViaLLM)
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok(bill({ lines: [] })));

    const res = await post(form());

    expect(res.status).toBe(400);
    expect(((await res.json()) as any).detail).toContain("本次账单");
  });

  it("供应商不一致时在 warnings 里提示，但不阻断结果", async () => {
    vi.mocked(recognizeBillViaLLM)
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok(bill({ supplierName: "Other Supplier", lines: [...(bill().lines as any)] })));

    const res = await post(form());

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.warnings.join(" ")).toContain("供应商名称不一致");
  });
});
