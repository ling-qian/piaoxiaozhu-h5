/**
 * 视觉 LLM 识别的失败回归。
 *
 * 这里全部用桩替换 fetch：要验证的是「模型返回各种东西时我们怎么处理」，
 * 不是模型本身。真模型的准确率用样例小票人工验过（7 字段全对）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recognizeTextViaLLM, recognizeViaLLM } from "./ocr-vision";

const ENV = {
  LLM_API_KEY: "key",
  LLM_BASE_URL: "https://llm.example.com/v1",
  LLM_MODEL_NAME: "test-vision",
};

const GOOD_JSON = JSON.stringify({
  merchant_name: "GOLDEN WOK CAFE",
  amount: 38.24,
  tax_amount: 3.04,
  invoice_date: "2026-10-28",
  category: { code: "food", l1: "餐饮", l2: "堂食", confidence: 0.9, reason: "菜单条目" },
  is_invoice: true,
  raw_text: "TOTAL 38.24",
});

function mockFetch(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }))
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("recognizeViaLLM", () => {
  it("未配 LLM_API_KEY 时直接返回 no_service", async () => {
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", { ...ENV, LLM_API_KEY: undefined });
    expect(r.ok).toBe(false);
    expect(r.failure).toBe("no_service");
  });

  it("正常 JSON：字段映射齐全", async () => {
    mockFetch(200, { choices: [{ message: { content: GOOD_JSON } }] });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);

    expect(r.ok).toBe(true);
    expect(r.data!.merchantName).toBe("GOLDEN WOK CAFE");
    expect(r.data!.amount).toBe(38.24);
    expect(r.data!.taxAmount).toBe(3.04);
    expect(r.data!.invoiceDate).toBe("2026-10-28");
    expect(r.data!.category!.code).toBe("food");
    expect(r.data!.isInvoice).toBe(true);
  });

  it("模型包了 ```json 围栏也能解析", async () => {
    mockFetch(200, { choices: [{ message: { content: "```json\n" + GOOD_JSON + "\n```" } }] });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(true);
    expect(r.data!.merchantName).toBe("GOLDEN WOK CAFE");
  });

  it("输出不是 JSON 时返回 bad_response，不抛异常", async () => {
    mockFetch(200, { choices: [{ message: { content: "这是一张小票，我看不太清。" } }] });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(false);
    expect(r.failure).toBe("bad_response");
  });

  it("服务商 5xx 返回 bad_response（退避一次，约 8 秒）", { timeout: 20_000 }, async () => {
    mockFetch(500, { error: "boom" });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(false);
    expect(r.failure).toBe("bad_response");
    // 重试逻辑真的跑了：两次请求而不是一次。再多会加剧网关按 IP 累计的限流
    expect(vi.mocked(fetch).mock.calls.length).toBe(2);
  });

  it("网络超时返回 timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      })
    );
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(false);
    expect(r.failure).toBe("timeout");
  });

  it("模型说不是票据时 is_invoice=false 并带警示", async () => {
    const notReceipt = JSON.stringify({
      merchant_name: null,
      amount: null,
      is_invoice: false,
      invoice_warning: "图片是二维码截图",
    });
    mockFetch(200, { choices: [{ message: { content: notReceipt } }] });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(true);
    expect(r.data!.isInvoice).toBe(false);
    expect(r.data!.invoiceWarning).toContain("二维码");
  });

  it("模型没给 category 时为 null 而不是编造", async () => {
    const noCat = JSON.stringify({ merchant_name: "X", amount: 1, is_invoice: true });
    mockFetch(200, { choices: [{ message: { content: noCat } }] });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.data!.category).toBeNull();
  });

  it("请求体默认带 response_format=json_object", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ choices: [{ message: { content: GOOD_JSON } }] }), { status: 200 });
      })
    );

    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(true);
    expect(bodies[0]!.response_format).toEqual({ type: "json_object" });
  });

  it("服务商 400 拒 response_format 时去掉参数立刻重发", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        if (bodies.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Unsupported parameter: 'response_format' is not supported" } }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: GOOD_JSON } }] }), { status: 200 });
      })
    );

    // 用独立模型名，避免模块级的「已拒绝」标记影响其他用例
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", {
      ...ENV,
      LLM_MODEL_NAME: "test-vision-nojson",
    });

    expect(r.ok).toBe(true);
    expect(bodies.length).toBe(2);
    expect(bodies[0]!.response_format).toEqual({ type: "json_object" });
    expect(bodies[1]!.response_format).toBeUndefined();
  });

  it("拒过一次后直接不带 response_format，不再多打一次 400", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ choices: [{ message: { content: GOOD_JSON } }] }), { status: 200 });
      })
    );

    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", {
      ...ENV,
      LLM_MODEL_NAME: "test-vision-nojson",
    });

    expect(r.ok).toBe(true);
    expect(bodies.length).toBe(1);
    expect(bodies[0]!.response_format).toBeUndefined();
  });

  it("模型在 JSON 前后多说一句也能解析", async () => {
    mockFetch(200, {
      choices: [{ message: { content: `这是识别结果：\n${GOOD_JSON}\n以上。` } }],
    });
    const r = await recognizeViaLLM("https://cos.example.com/img.jpg?sig=1", ENV);
    expect(r.ok).toBe(true);
    expect(r.data!.merchantName).toBe("GOLDEN WOK CAFE");
  });
});

describe("recognizeTextViaLLM", () => {
  it("PDF 文字走纯文本消息，不塞 image_url", async () => {
    const bodies: Array<Record<string, any>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ choices: [{ message: { content: GOOD_JSON } }] }), {
          status: 200,
        });
      })
    );

    const r = await recognizeTextViaLLM("Supplier invoice total 38.24", ENV);

    expect(r.ok).toBe(true);
    const content = bodies[0]!.messages[0].content;
    // 文本模式用字符串，不混入任何图片 part
    expect(typeof content).toBe("string");
    expect(content).toContain("Supplier invoice total 38.24");
    // 原文由调用方写入，模型不需要复述
    expect(r.data!.rawText).toBeNull();
  });

  it("空文本直接返回 bad_response，不发请求", async () => {
    const r = await recognizeTextViaLLM("   ", ENV);
    expect(r.ok).toBe(false);
    expect(r.failure).toBe("bad_response");
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});
