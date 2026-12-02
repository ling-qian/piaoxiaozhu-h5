/**
 * 发票行项目的回归。
 *
 * 行项目只服务价格历史与明细展示，不进入会计汇总；因此这里重点锁住
 * 「坏行丢弃而不是整票失败」「数量/单价推导」「60 行截断」「合计容差」
 * 以及两条价格取数口径（明细行 + 对账单行、排除红票与非商品行）。
 */

import { describe, expect, it } from "vitest";

import {
  MAX_INVOICE_LINES,
  PRICE_ROWS_SQL,
  flipLineSigns,
  insertRecordLines,
  loadRecordLines,
  normalizeInvoiceLineDraft,
  normalizeInvoiceLines,
  priceRowsArgs,
  summarizeLineCheck,
} from "./invoice-lines";

function line(overrides: Record<string, unknown> = {}) {
  return { item_name: "鸡蛋", amount: 60, ...overrides };
}

describe("normalizeInvoiceLineDraft", () => {
  it("读取商品名、数量、单位与金额", () => {
    const out = normalizeInvoiceLineDraft(
      line({ quantity: 30, unit: "Cases", unit_price: 2, tax_amount: 0.6, confidence: 0.9 })
    );

    expect(out).toMatchObject({
      itemName: "鸡蛋",
      quantity: 30,
      unit: "case",
      unitPrice: 2,
      amount: 60,
      taxAmount: 0.6,
      lineType: "item",
      confidence: 0.9,
    });
  });

  it("没有商品名、金额为零或非对象的行直接丢弃", () => {
    expect(normalizeInvoiceLineDraft(null)).toBeNull();
    expect(normalizeInvoiceLineDraft("鸡蛋 60")).toBeNull();
    expect(normalizeInvoiceLineDraft({ amount: 60 })).toBeNull();
    expect(normalizeInvoiceLineDraft({ item_name: "  ", amount: 60 })).toBeNull();
    expect(normalizeInvoiceLineDraft({ item_name: "鸡蛋", amount: 0 })).toBeNull();
    expect(normalizeInvoiceLineDraft({ item_name: "鸡蛋" })).toBeNull();
  });

  it("缺单价时按金额 ÷ 数量推导，保留 4 位小数", () => {
    const out = normalizeInvoiceLineDraft(line({ amount: 10, quantity: 3 }));
    expect(out!.unitPrice).toBe(3.3333);
  });

  it("数量非正时置空，不会用 0 做除数", () => {
    expect(normalizeInvoiceLineDraft(line({ quantity: 0 }))!.quantity).toBeNull();
    expect(normalizeInvoiceLineDraft(line({ quantity: -2 }))!.quantity).toBeNull();
    expect(normalizeInvoiceLineDraft(line({ quantity: 0 }))!.unitPrice).toBeNull();
  });

  it("折扣行保留负金额，不会被当成非法行丢掉", () => {
    const out = normalizeInvoiceLineDraft(
      line({ item_name: "整单折扣", amount: -5, type: "discount" })
    );
    expect(out!.amount).toBe(-5);
    expect(out!.lineType).toBe("discount");
  });

  it("按关键词推断类型：运费、折扣、押金，其余算商品", () => {
    expect(normalizeInvoiceLineDraft(line({ item_name: "配送费" }))!.lineType).toBe("freight");
    expect(normalizeInvoiceLineDraft(line({ item_name: "Shipping" }))!.lineType).toBe("freight");
    expect(normalizeInvoiceLineDraft(line({ item_name: "优惠减免" }))!.lineType).toBe("discount");
    expect(normalizeInvoiceLineDraft(line({ item_name: "包装押金" }))!.lineType).toBe("deposit");
    expect(normalizeInvoiceLineDraft(line({ item_name: "牛奶" }))!.lineType).toBe("item");
  });

  it("模型给了合法类型就用模型给的，非法类型回退到关键词", () => {
    expect(
      normalizeInvoiceLineDraft(line({ item_name: "牛奶", type: "freight" }))!.lineType
    ).toBe("freight");
    expect(
      normalizeInvoiceLineDraft(line({ item_name: "运费", type: "unknown" }))!.lineType
    ).toBe("freight");
  });

  it("置信度夹到 0–1，长文本截断", () => {
    expect(normalizeInvoiceLineDraft(line({ confidence: 1.8 }))!.confidence).toBe(1);
    expect(normalizeInvoiceLineDraft(line({ confidence: -0.2 }))!.confidence).toBe(0);

    const out = normalizeInvoiceLineDraft(
      line({ item_name: "鸡".repeat(300), raw_line: "x".repeat(600) })
    );
    expect(out!.itemName).toHaveLength(200);
    expect(out!.rawLine).toHaveLength(500);
  });

  it("兼容模型返回的别名键名", () => {
    const out = normalizeInvoiceLineDraft({
      description: "Milk 1L",
      line_amount: "12.5",
      qty: "2",
      uom: "bottles",
      price: "6.25",
    });
    expect(out).toMatchObject({
      itemName: "Milk 1L",
      amount: 12.5,
      quantity: 2,
      unit: "bottle",
      unitPrice: 6.25,
    });
  });
});

describe("normalizeInvoiceLines", () => {
  it("非数组返回空数组，坏行只丢自己", () => {
    expect(normalizeInvoiceLines(null)).toEqual([]);
    expect(normalizeInvoiceLines({})).toEqual([]);
    expect(
      normalizeInvoiceLines([line(), null, { item_name: "" }, line({ item_name: "牛奶" })])
    ).toHaveLength(2);
  });

  it("超过 60 行时截断，避免异常输出撑爆写库", () => {
    const raw = Array.from({ length: MAX_INVOICE_LINES + 5 }, (_, i) =>
      line({ item_name: `商品${i}`, amount: i + 1 })
    );
    const out = normalizeInvoiceLines(raw);
    expect(out).toHaveLength(MAX_INVOICE_LINES);
    expect(out.at(-1)!.itemName).toBe(`商品${MAX_INVOICE_LINES - 1}`);
  });
});

describe("flipLineSigns", () => {
  it("红票明细翻成负数，折扣行方向保持不变", () => {
    const out = flipLineSigns([
      {
        itemName: "鸡蛋",
        quantity: 30,
        unit: "case",
        unitPrice: 2,
        amount: 60,
        taxAmount: 5.4,
        lineType: "item",
        confidence: null,
        rawLine: null,
      },
      {
        itemName: "折扣",
        quantity: null,
        unit: null,
        unitPrice: null,
        amount: -5,
        taxAmount: null,
        lineType: "discount",
        confidence: null,
        rawLine: null,
      },
    ]);

    expect(out.map((l) => l.amount)).toEqual([-60, 5]);
    expect(out[0]!.taxAmount).toBe(-5.4);
    expect(out[1]!.taxAmount).toBeNull();
    // 单价是商品的属性，不随票面方向变化
    expect(out[0]!.unitPrice).toBe(2);
  });
});

describe("summarizeLineCheck", () => {
  const lines = [{ amount: 60 }, { amount: 12 }];

  it("合计与票面一致时通过", () => {
    expect(summarizeLineCheck(lines, 72)).toEqual({
      sum: 72,
      total: 72,
      ok: true,
      diff: 0,
    });
  });

  it("几分钱舍入差在容差内", () => {
    expect(summarizeLineCheck(lines, 72.01).ok).toBe(true);
    expect(summarizeLineCheck(lines, 71.99).ok).toBe(true);
  });

  it("差出一整行时标记不一致", () => {
    const check = summarizeLineCheck(lines, 132);
    expect(check.ok).toBe(false);
    expect(check.diff).toBe(-60);
  });

  it("票面总额缺失时不判断对错", () => {
    expect(summarizeLineCheck(lines, null)).toEqual({
      sum: 72,
      total: null,
      ok: true,
      diff: null,
    });
  });

  it("容差随金额放大，但最低 0.02", () => {
    expect(summarizeLineCheck([{ amount: 5000 }], 5060).ok).toBe(false); // 差 1.2% > 1%
    expect(summarizeLineCheck([{ amount: 5000 }], 5040).ok).toBe(true); // 差 0.8% ≤ 1%
    expect(summarizeLineCheck([{ amount: 1 }], 1.03).ok).toBe(false); // 差 3 分 > 0.02
  });
});

interface Prepared {
  sql: string;
  args: unknown[];
}

function fakeDb() {
  const prepared: Prepared[] = [];
  const db = {
    prepare(sql: string) {
      const stmt = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          stmt.args = args;
          prepared.push({ sql, args });
          return stmt;
        },
        async all() {
          return { results: [] };
        },
      };
      return stmt;
    },
    async batch(stmts: unknown[]) {
      return stmts.map(() => ({ success: true }));
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

describe("insertRecordLines / loadRecordLines", () => {
  it("逐行写入，占位符与绑定参数一一对应，行号从 1 开始", async () => {
    const { db, prepared } = fakeDb();
    const count = await insertRecordLines(db, {
      recordId: "record-1",
      userId: "user-1",
      projectId: "project-1",
      createdAt: "2026-12-01T00:00:00Z",
      lines: [
        {
          itemName: "鸡蛋",
          quantity: 30,
          unit: "case",
          unitPrice: 2,
          amount: 60,
          taxAmount: null,
          lineType: "item",
          confidence: null,
          rawLine: null,
        },
        {
          itemName: "运费",
          quantity: null,
          unit: "case",
          unitPrice: null,
          amount: 5,
          taxAmount: null,
          lineType: "freight",
          confidence: null,
          rawLine: null,
        },
      ],
    });

    expect(count).toBe(2);
    expect(prepared).toHaveLength(2);
    for (const stmt of prepared) {
      expect(stmt.sql).toContain("INSERT INTO invoice_record_lines");
      expect(stmt.args).toHaveLength(15);
      expect(stmt.args.slice(1, 4)).toEqual(["record-1", "user-1", "project-1"]);
    }
    expect(prepared[0]!.args[4]).toBe(1);
    expect(prepared[1]!.args[4]).toBe(2);
    expect(prepared[1]!.args[11]).toBe("freight");
  });

  it("没有明细时不发起写库", async () => {
    const { db, prepared } = fakeDb();
    expect(
      await insertRecordLines(db, {
        recordId: "record-1",
        userId: "user-1",
        projectId: "project-1",
        createdAt: "2026-12-01T00:00:00Z",
        lines: [],
      })
    ).toBe(0);
    expect(prepared).toHaveLength(0);
  });

  it("按用户与记录读取，结果为空时返回空数组", async () => {
    const { db, prepared } = fakeDb();
    expect(await loadRecordLines(db, "record-1", "user-1")).toEqual([]);
    expect(prepared[0]!.sql).toContain("FROM invoice_record_lines");
    expect(prepared[0]!.sql).toContain("record_id = ? AND user_id = ?");
    expect(prepared[0]!.args).toEqual(["record-1", "user-1"]);
  });
});

describe("PRICE_ROWS_SQL", () => {
  it("合并明细行与对账单行，排除红票与非商品行", () => {
    expect(PRICE_ROWS_SQL).toContain("FROM invoice_record_lines");
    expect(PRICE_ROWS_SQL).toContain("UNION ALL");
    expect(PRICE_ROWS_SQL).toContain("COALESCE(r.invoice_status, 'normal') <> 'red'");
    expect(PRICE_ROWS_SQL).toContain("COALESCE(invoice_status, 'normal') <> 'red'");
    expect(PRICE_ROWS_SQL).toContain("line_type = 'item'");
    expect(PRICE_ROWS_SQL).toContain("direction = 'out'");
  });

  it("两个来源各绑定一份项目/用户/起始日期", () => {
    expect(priceRowsArgs("p1", "u1", "2026-06-01")).toEqual([
      "p1",
      "u1",
      "2026-06-01",
      "p1",
      "u1",
      "2026-06-01",
    ]);
  });
});
