import { describe, expect, it } from "vitest";

import {
  buildPriceHistory,
  monthKeys,
  normalizeItemName,
  normalizeMerchantName,
} from "./price-history";

describe("normalizeItemName", () => {
  it("全角、大小写与行尾金额/数量噪声都归一掉", () => {
    expect(normalizeItemName("Ｃｏｃａ－Ｃｏｌａ 330ml × 24 ￥58.00")).toBe("coca-cola 330ml");
  });

  it("保留规格文本——规格差异本身就是涨价原因", () => {
    expect(normalizeItemName(" 鸡蛋  30枚 ")).toBe("鸡蛋 30枚");
    expect(normalizeItemName("Milk 1L 12.00")).toBe("milk 1l");
  });

  it("剥掉货币前缀金额", () => {
    expect(normalizeItemName("土豆 ￥12.00")).toBe("土豆");
    expect(normalizeItemName("Onion $5")).toBe("onion");
  });

  it("空值、纯数字返回 null", () => {
    expect(normalizeItemName(null)).toBeNull();
    expect(normalizeItemName("   ")).toBeNull();
    expect(normalizeItemName("12.00")).toBeNull();
  });
});

describe("normalizeMerchantName", () => {
  it("只折叠大小写与空白，不改措辞", () => {
    expect(normalizeMerchantName("  ＳＹＳＣＯ  Food ")).toBe("sysco food");
    expect(normalizeMerchantName("")).toBeNull();
  });
});

describe("monthKeys", () => {
  it("从当月往回数，跨年也连续", () => {
    expect(monthKeys(3, new Date(Date.UTC(2026, 0, 15)))).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
    ]);
  });
});

describe("buildPriceHistory", () => {
  const MONTHS = ["2026-09", "2026-10"];

  const row = (overrides: Partial<Parameters<typeof buildPriceHistory>[0][number]> = {}) => ({
    merchant_name: "Sysco",
    item_name: "鸡蛋 30枚",
    amount: 60,
    invoice_date: "2026-09-03",
    ...overrides,
  });

  it("同一供应商同一商品按大小写归一后合并，并补齐空月", () => {
    const { items } = buildPriceHistory(
      [
        row({ amount: 60 }),
        row({ amount: 62 }),
        row({ item_name: "鸡蛋 30枚".toUpperCase(), amount: 64, invoice_date: "2026-10-02" }),
      ],
      MONTHS
    );

    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.merchant_name).toBe("Sysco");
    expect(item.occurrences).toBe(3);
    expect(item.months).toEqual([
      { month: "2026-09", total: 122, avg: 61, count: 2 },
      { month: "2026-10", total: 64, avg: 64, count: 1 },
    ]);
    expect(item.change_amount).toBe(3);
    expect(item.change_pct).toBe(4.92);
  });

  it("只出现一次的商品不展示", () => {
    const { items } = buildPriceHistory([row()], MONTHS);
    expect(items).toHaveLength(0);
  });

  it("不同供应商不合并", () => {
    const { items } = buildPriceHistory(
      [row(), row({ merchant_name: "Fresh Co", amount: 65 })],
      MONTHS
    );
    expect(items).toHaveLength(0);
  });

  it("只有一个月有数据时不算环比", () => {
    const { items } = buildPriceHistory(
      [row({ amount: 60 }), row({ amount: 62 })],
      MONTHS
    );
    expect(items[0]!.change_pct).toBeNull();
    expect(items[0]!.change_amount).toBeNull();
    expect(items[0]!.latest?.month).toBe("2026-09");
  });

  it("缺月份补 null，保证前端 X 轴对齐", () => {
    const { items } = buildPriceHistory(
      [
        row({ invoice_date: "2026-09-03" }),
        row({ invoice_date: "2026-09-20" }),
        row({ invoice_date: "2026-10-03" }),
      ],
      ["2026-08", "2026-09", "2026-10"]
    );
    expect(items[0]!.months[0]).toEqual({ month: "2026-08", total: null, avg: null, count: 0 });
  });

  it("跳过金额为空或非正的行，日期不在窗口内的也跳过", () => {
    const { items } = buildPriceHistory(
      [
        row({ amount: null }),
        row({ amount: 0 }),
        row({ invoice_date: "2026-01-01" }),
      ],
      MONTHS
    );
    expect(items).toHaveLength(0);
  });

  it("按涨幅从高到低排序，没有环比的排最后", () => {
    const { items } = buildPriceHistory(
      [
        row({ item_name: "大米", amount: 100 }),
        row({ item_name: "大米", amount: 120, invoice_date: "2026-10-01" }),
        row({ item_name: "面粉", amount: 50 }),
        row({ item_name: "面粉", amount: 52, invoice_date: "2026-10-01" }),
        row({ item_name: "纸巾", amount: 10, invoice_date: "2026-10-05" }),
        row({ item_name: "纸巾", amount: 11, invoice_date: "2026-10-06" }),
      ],
      MONTHS
    );

    expect(items.map((i) => i.item_name)).toEqual(["大米", "面粉", "纸巾"]);
  });
});
