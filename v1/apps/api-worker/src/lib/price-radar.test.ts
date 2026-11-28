/**
 * 价格雷达的聚合回归。
 *
 * 固定 `now`，不依赖跑测试当天是哪天：雷达要判断「最近还在进货」，
 * 用真实时间会让用例过几天自己失效。
 */

import { describe, expect, it } from "vitest";

import { buildPriceRadar, daysAgo, radarBasis, type RadarRow } from "./price-radar";

const NOW = new Date("2026-11-28T12:00:00Z");

function row(overrides: Partial<RadarRow> = {}): RadarRow {
  return {
    merchant_name: "Sysco",
    item_name: "鸡蛋",
    amount: 60,
    quantity: 30,
    unit: "枚",
    invoice_date: "2026-11-10",
    ...overrides,
  };
}

function radar(rows: RadarRow[], opts: { days?: number; limit?: number } = {}) {
  return buildPriceRadar(rows, { days: 30, limit: 20, now: NOW, ...opts });
}

describe("daysAgo", () => {
  it("按 UTC 往回数，跨月也对", () => {
    expect(daysAgo(30, NOW)).toBe("2026-10-29");
  });
});

describe("buildPriceRadar", () => {
  it("最近一次对比上一次，按单价算涨跌", () => {
    const r = radar([row({ amount: 60 }), row({ amount: 66, invoice_date: "2026-11-20" })]);

    expect(r.since).toBe("2026-10-29");
    expect(r.scanned).toBe(1);

    const item = r.items[0]!;
    expect(item.basis).toBe("unit_price");
    expect(item.unit).toBe("枚");
    expect(item.latest).toEqual({ date: "2026-11-20", price: 2.2, quantity: 30, unit: "枚" });
    expect(item.previous).toEqual({ date: "2026-11-10", price: 2, quantity: 30, unit: "枚" });
    expect(item.change_amount).toBe(0.2);
    expect(item.change_pct).toBe(10);
  });

  it("同一天的多行先合成一个点，避免自己跟自己比出涨价", () => {
    const r = radar([
      row({ amount: 60 }),
      row({ amount: 66 }),
      row({ amount: 100, quantity: 50, invoice_date: "2026-11-20" }),
    ]);

    const item = r.items[0]!;
    // 11-10 两行合计 126 元 / 60 枚 = 2.1，而不是 2 与 2.2 两个点
    expect(item.previous).toEqual({ date: "2026-11-10", price: 2.1, quantity: 60, unit: "枚" });
    expect(item.latest.price).toBe(2);
    expect(item.change_amount).toBe(-0.1);
    expect(item.change_pct).toBe(-4.76);
  });

  it("单位混用时退回整行金额，不把换包装当成涨价", () => {
    const r = radar([
      row({ amount: 60, quantity: 3, unit: "case" }),
      row({ amount: 75, quantity: 2, unit: "box", invoice_date: "2026-11-20" }),
    ]);

    const item = r.items[0]!;
    expect(item.basis).toBe("line_amount");
    expect(item.unit).toBeNull();
    expect(item.latest).toEqual({ date: "2026-11-20", price: 75, quantity: null, unit: null });
    expect(item.previous.price).toBe(60);
    expect(item.change_amount).toBe(15);
    expect(item.change_pct).toBe(25);
  });

  it("最近一次进货早于窗口就跳过——停售商品不该占版面", () => {
    const r = radar([
      row({ invoice_date: "2026-05-01", amount: 60, quantity: 10, unit: "ea" }),
      row({ invoice_date: "2026-05-15", amount: 66, quantity: 10, unit: "ea" }),
    ]);

    expect(r.items).toHaveLength(0);
    expect(r.scanned).toBe(0);
  });

  it("只出现一次的商品没有可比对象", () => {
    expect(radar([row()]).items).toHaveLength(0);
  });

  it("按涨幅从高到低排序，limit 只截结果不影响 scanned", () => {
    const r = radar(
      [
        row({ item_name: "A", amount: 10, quantity: 1, unit: "ea", invoice_date: "2026-11-01" }),
        row({ item_name: "A", amount: 15, quantity: 1, unit: "ea", invoice_date: "2026-11-20" }),
        row({ item_name: "B", amount: 100, quantity: 1, unit: "ea", invoice_date: "2026-11-02" }),
        row({ item_name: "B", amount: 110, quantity: 1, unit: "ea", invoice_date: "2026-11-21" }),
        row({ item_name: "C", amount: 200, quantity: 1, unit: "ea", invoice_date: "2026-11-03" }),
        row({ item_name: "C", amount: 160, quantity: 1, unit: "ea", invoice_date: "2026-11-22" }),
      ],
      { limit: 2 }
    );

    expect(r.items.map((i) => i.item_name)).toEqual(["A", "B"]);
    expect(r.scanned).toBe(3);
  });

  it("供应商与商品按归一化合并，复数单位也归成同一个", () => {
    const r = radar([
      row({
        merchant_name: "ＳＹＳＣＯ",
        item_name: "Flour 25kg",
        amount: 60,
        quantity: 3,
        unit: "LBS",
        invoice_date: "2026-11-01",
      }),
      row({
        merchant_name: "sysco",
        item_name: "flour 25kg",
        amount: 66,
        quantity: 3,
        unit: "lbs",
        invoice_date: "2026-11-15",
      }),
    ]);

    expect(r.items).toHaveLength(1);
    expect(r.items[0]!.unit).toBe("lb");
    expect(r.items[0]!.basis).toBe("unit_price");
    expect(r.items[0]!.change_pct).toBe(10);
  });

  it("金额非法、日期格式不对、商品或供应商为空的行走不进聚合", () => {
    const r = radar([
      row({ amount: null }),
      row({ amount: -5 }),
      row({ invoice_date: "2026/11/10" }),
      row({ item_name: "   " }),
      row({ merchant_name: null }),
    ]);

    expect(r.items).toHaveLength(0);
    expect(r.scanned).toBe(0);
  });
});

describe("radarBasis", () => {
  it("空结果按整行金额，纯单价与混合各自说清楚", () => {
    expect(radarBasis([])).toBe("line_amount");

    const unitOnly = radar([row(), row({ amount: 66, invoice_date: "2026-11-20" })]);
    expect(radarBasis(unitOnly.items)).toBe("unit_price");

    const mixed = radar([
      row(),
      row({ amount: 66, invoice_date: "2026-11-20" }),
      row({ item_name: "牛奶", quantity: null, unit: null, amount: 10, invoice_date: "2026-11-01" }),
      row({ item_name: "牛奶", quantity: null, unit: null, amount: 12, invoice_date: "2026-11-21" }),
    ]);
    expect(radarBasis(mixed.items)).toBe("mixed");
  });
});
