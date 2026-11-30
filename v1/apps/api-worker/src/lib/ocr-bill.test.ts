/**
 * 账单识别的解析回归。
 *
 * 只测「模型输出各种畸形数据时我们怎么处理」。真模型的准确率要靠真实
 * 对账单抽样，不在这里假装。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assessBillLines, MAX_BILL_LINES, recognizeBillViaLLM } from "./ocr-bill";

const ENV = {
  LLM_API_KEY: "key",
  LLM_BASE_URL: "https://llm.example.com/v1",
  LLM_MODEL_NAME: "test-vision",
};

function mockContent(content: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
    )
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("recognizeBillViaLLM", () => {
  it("未配 LLM_API_KEY 时返回 no_service", async () => {
    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", { ...ENV, LLM_API_KEY: undefined });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failure).toBe("no_service");
  });

  it("多行明细按顺序编号，金额非法的行被丢掉", async () => {
    mockContent(
      JSON.stringify({
        supplier_name: "Sysco",
        period_start: "2026-10-01",
        period_end: "2026-10-31",
        currency: "USD",
        total_amount: 120.5,
        lines: [
          { description: "Flour 25kg", amount: 42.5, category: { code: "other", l1: "Pantry", l2: "Dry goods", confidence: 0.88 } },
          { description: "Unreadable row", amount: null },
          { description: "Milk 4gal", amount: 78, category: { code: "other", l1: "Pantry", l2: "Dairy", confidence: 1.6 } },
        ],
      })
    );

    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.data.supplierName).toBe("Sysco");
    expect(r.data.lines).toHaveLength(2);
    expect(r.data.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(r.data.lines[0]!.amount).toBe(42.5);
    // 置信度超过 1 时截到 1，避免前端进度条画到框外
    expect(r.data.lines[1]!.confidence).toBe(1);
  });

  it("模型没给总额时用明细求和兜底", async () => {
    mockContent(JSON.stringify({ lines: [{ description: "A", amount: 10 }, { description: "B", amount: 2.5 }] }));
    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.totalAmount).toBe(12.5);
  });

  it("行数超过上限时截断", async () => {
    const lines = Array.from({ length: MAX_BILL_LINES + 5 }, (_, i) => ({ description: `L${i}`, amount: 1 }));
    mockContent(JSON.stringify({ lines }));
    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.lines).toHaveLength(MAX_BILL_LINES);
  });

  it("模型输出不是 JSON 时返回 bad_response", async () => {
    mockContent("Sorry, I cannot read this image.");
    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ENV);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failure).toBe("bad_response");
  });

  it("数量、单位、单价：有数量时按金额重算单价", async () => {
    mockContent(
      JSON.stringify({
        lines: [
          { description: "Eggs", amount: 60, quantity: 30, unit: "Cases", unit_price: 1 },
          { description: "Milk", amount: 12, unit_price: "3" },
          { description: "Bread", amount: 5, quantity: 0, unit: "lb" },
        ],
      })
    );

    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const [eggs, milk, bread] = r.data.lines;
    // 模型给的单价 1 与行金额对不上，以 60 ÷ 30 = 2 为准
    expect(eggs!.quantity).toBe(30);
    expect(eggs!.unit).toBe("case");
    expect(eggs!.unitPrice).toBe(2);
    // 没有数量时保留模型读到的单价
    expect(milk!.quantity).toBeNull();
    expect(milk!.unitPrice).toBe(3);
    // 数量为 0 视为没读出来，不能当成 0 件
    expect(bread!.quantity).toBeNull();
    expect(bread!.unit).toBe("lb");
    expect(bread!.unitPrice).toBeNull();
  });
});

describe("assessBillLines", () => {
  it("按磅计价、数量×单价与金额自洽的行不报问题", () => {
    const issues = assessBillLines(
      [{ description: "CHICKEN", amount: 526.85, quantity: 179.2, unit: "LB", unit_price: 2.94 }],
      2267.43
    );
    expect(issues).toEqual([]);
  });

  it("数量×单价与金额对不上时报告 amount_mismatch", () => {
    const issues = assessBillLines(
      [{ description: "EGGS", amount: 127, quantity: 3, unit: "CS", unit_price: 42.6 }],
      2049.47
    );
    expect(issues.map((i) => i.code)).toContain("amount_mismatch");
  });

  it("箱/袋的数量出现小数、单价过低时视为列错位", () => {
    const issues = assessBillLines(
      [
        { description: "FLOUR", amount: 88.6, quantity: 22.15, unit: "BAG", unit_price: 4 },
        { description: "SUGAR", amount: 69.8, quantity: 2, unit: "BAG", unit_price: 0.5 },
      ],
      null
    );
    const codes = issues.map((i) => i.code);
    expect(codes).toContain("suspicious_quantity");
    expect(codes).toContain("suspicious_price");
  });

  it("重复行、读不出的金额、明细超过总额都会报出来", () => {
    const issues = assessBillLines(
      [
        { description: "RICE", amount: 175.6, quantity: 4, unit: "BAG", unit_price: 43.9 },
        { description: "RICE", amount: 175.6, quantity: 4, unit: "BAG", unit_price: 43.9 },
        { description: "SOY", amount: null },
      ],
      300
    );
    const codes = issues.map((i) => i.code);
    expect(codes).toContain("duplicate_row");
    expect(codes).toContain("dropped_amount");
    expect(codes).toContain("lines_exceed_total");
  });
});

describe("两段式识别", () => {
  const ESC_ENV = { ...ENV, LLM_STRONG_MODEL_NAME: "test-strong" };

  function billJson(supplier: string, amount: number) {
    return JSON.stringify({
      supplier_name: supplier,
      total_amount: 200,
      currency: "USD",
      lines: [{ description: "EGGS", amount, quantity: 3, unit: "CS", unit_price: 42.6 }],
    });
  }

  function mockByModel(map: Record<string, string | { status: number; body?: string }>) {
    const mock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const entry = map[body.model];
      if (typeof entry === "string") {
        return new Response(JSON.stringify({ choices: [{ message: { content: entry } }] }), {
          status: 200,
        });
      }
      return new Response(entry?.body ?? "{}", { status: entry?.status ?? 500 });
    });
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  function calledBodies(mock: ReturnType<typeof mockByModel>): any[] {
    return mock.mock.calls.map(([, init]) => JSON.parse(String(init?.body ?? "{}")));
  }

  it("首轮数量×单价对不上时升级到强模型，采用问题更少的结果", async () => {
    const mock = mockByModel({
      "test-vision": billJson("Flash Co", 127),
      "test-strong": billJson("Pro Co", 127.8),
    });

    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ESC_ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.data.supplierName).toBe("Pro Co");
    expect(r.data.warning).toBeNull();

    const bodies = calledBodies(mock);
    expect(bodies.map((b) => b.model)).toEqual(["test-vision", "test-strong"]);
    expect(bodies.map((b) => b.max_tokens)).toEqual([4000, 16000]);
  });

  it("首轮校验通过时不调用强模型", async () => {
    const mock = mockByModel({
      "test-vision": billJson("Flash Co", 127.8),
      "test-strong": { status: 400 },
    });

    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ESC_ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.data.supplierName).toBe("Flash Co");
    expect(calledBodies(mock)).toHaveLength(1);
  });

  it("强模型失败时保留首轮结果，并提示复核", async () => {
    const mock = mockByModel({
      "test-vision": billJson("Flash Co", 127),
      "test-strong": { status: 400, body: "bad request" },
    });

    const r = await recognizeBillViaLLM("https://cos.example.com/a.jpg", ESC_ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.data.supplierName).toBe("Flash Co");
    expect(r.data.warning).toContain("核对");
    expect(calledBodies(mock)).toHaveLength(2);
  });
});
