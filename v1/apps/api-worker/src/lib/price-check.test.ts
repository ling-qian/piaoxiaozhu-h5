/**
 * 免费比价的聚合口径。
 *
 * 这些用例锁住三件事：
 *   1. 同一商品多行先合并，不能左边自己跟自己比；
 *   2. 单价只在「数量完整 + 单位一致」时使用，否则退回整行金额并说明原因；
 *   3. 只在其中一张账单出现的商品不参与涨跌，但要在 summary 里数出来。
 */

import { describe, expect, it } from "vitest";

import { comparePriceCheck, type PriceCheckLine } from "./price-check";

function line(overrides: Partial<PriceCheckLine> = {}): PriceCheckLine {
  return {
    description: "鸡蛋 30枚",
    amount: 60,
    quantity: 30,
    unit: "枚",
    ...overrides,
  };
}

function compare(previous: PriceCheckLine[], current: PriceCheckLine[], limit?: number) {
  return comparePriceCheck({ lines: previous }, { lines: current }, { limit });
}

describe("comparePriceCheck", () => {
  it("同单位时按单价比较，金额与数量一起给出", () => {
    const r = compare([line()], [line({ amount: 66 })]);

    expect(r.summary).toMatchObject({ matched: 1, increased: 1, decreased: 0, unchanged: 0 });
    expect(r.average_increase_pct).toBe(10);

    const item = r.increases[0]!;
    expect(item.basis).toBe("unit_price");
    expect(item.unit).toBe("枚");
    expect(item.previous_price).toBe(2);
    expect(item.current_price).toBe(2.2);
    expect(item.change_amount).toBe(0.2);
    expect(item.change_pct).toBe(10);
    expect(item.previous_amount).toBe(60);
    expect(item.current_amount).toBe(66);
    expect(item.previous_quantity).toBe(30);
    expect(item.current_quantity).toBe(30);
    expect(item.unit_changed).toBe(false);
  });

  it("同一商品的多行先合并，再和另一张账单比较", () => {
    const r = compare(
      [line({ amount: 30, quantity: 15 }), line({ amount: 30, quantity: 15 })],
      [line({ amount: 66, quantity: 30 })]
    );

    const item = r.increases[0]!;
    expect(item.previous_amount).toBe(60);
    expect(item.previous_price).toBe(2);
    expect(item.current_price).toBe(2.2);
    expect(item.change_pct).toBe(10);
  });

  it("单位不同时退回整行金额，并标出单位变化", () => {
    const r = compare(
      [line({ amount: 60, quantity: 3, unit: "case" })],
      [line({ amount: 75, quantity: 2, unit: "box" })]
    );

    const item = r.increases[0]!;
    expect(item.basis).toBe("line_amount");
    expect(item.unit).toBeNull();
    expect(item.previous_unit).toBe("case");
    expect(item.current_unit).toBe("box");
    expect(item.unit_changed).toBe(true);
    expect(item.previous_price).toBe(60);
    expect(item.current_price).toBe(75);
    expect(item.change_pct).toBe(25);
  });

  it("缺数量时退回整行金额，不瞎算单价", () => {
    const r = compare(
      [line({ quantity: null, unit: null })],
      [line({ amount: 72, quantity: null, unit: null })]
    );

    const item = r.increases[0]!;
    expect(item.basis).toBe("line_amount");
    expect(item.previous_price).toBe(60);
    expect(item.current_price).toBe(72);
    expect(item.previous_quantity).toBeNull();
    expect(item.change_pct).toBe(20);
  });

  it("一张账单内部单位混用时，也只比整行金额", () => {
    const r = compare(
      [line({ amount: 60, quantity: 3, unit: "case" }), line({ amount: 20, quantity: 2, unit: "box" })],
      [line({ amount: 90, quantity: 3, unit: "case" })]
    );

    const item = r.increases[0]!;
    expect(item.basis).toBe("line_amount");
    expect(item.previous_price).toBe(80);
    expect(item.current_price).toBe(90);
    expect(item.previous_quantity).toBeNull();
  });

  it("只在一张账单出现的商品不计入涨跌，但 summary 要数出来", () => {
    const r = compare(
      [line(), line({ description: "牛奶 1L", amount: 10, quantity: 1, unit: "bottle" })],
      [line({ amount: 66 }), line({ description: "面粉 5kg", amount: 30, quantity: 1, unit: "bag" })]
    );

    expect(r.summary).toMatchObject({
      previous_items: 2,
      current_items: 2,
      matched: 1,
      only_previous: 1,
      only_current: 1,
    });
  });

  it("尾数抖动和 0.1% 以内的变化算没变", () => {
    const r = compare([line({ amount: 60 })], [line({ amount: 60.01 })]);

    expect(r.summary.unchanged).toBe(1);
    expect(r.increases).toHaveLength(0);
    expect(r.decreases).toHaveLength(0);
  });

  it("忽略没有描述、金额非正或读不出的行", () => {
    const r = compare(
      [line({ description: null }), line({ amount: null }), line({ amount: 0 }), line()],
      [line({ description: "  " }), line({ amount: -1 }), line({ amount: 66 })]
    );

    expect(r.summary.previous_items).toBe(1);
    expect(r.summary.current_items).toBe(1);
    expect(r.summary.matched).toBe(1);
  });

  it("涨价按涨幅降序、降价按跌幅升序，平均值分开算", () => {
    const previous = [
      line({ description: "A", amount: 100, quantity: 1, unit: "each" }),
      line({ description: "B", amount: 100, quantity: 1, unit: "each" }),
      line({ description: "C", amount: 100, quantity: 1, unit: "each" }),
      line({ description: "D", amount: 100, quantity: 1, unit: "each" }),
    ];
    const current = [
      line({ description: "A", amount: 110, quantity: 1, unit: "each" }),
      line({ description: "B", amount: 130, quantity: 1, unit: "each" }),
      line({ description: "C", amount: 80, quantity: 1, unit: "each" }),
      line({ description: "D", amount: 50, quantity: 1, unit: "each" }),
    ];

    const r = compare(previous, current);

    expect(r.increases.map((i) => i.item_name)).toEqual(["B", "A"]);
    expect(r.decreases.map((i) => i.item_name)).toEqual(["D", "C"]);
    expect(r.average_increase_pct).toBe(20);
    expect(r.average_decrease_pct).toBe(-35);
  });

  it("limit 只截断列表，summary 仍按全量统计", () => {
    const previous = Array.from({ length: 5 }, (_, i) =>
      line({ description: `商品${i}`, amount: 100, quantity: 1, unit: "each" })
    );
    const current = Array.from({ length: 5 }, (_, i) =>
      line({ description: `商品${i}`, amount: 110 + i, quantity: 1, unit: "each" })
    );

    const r = compare(previous, current, 2);

    expect(r.increases).toHaveLength(2);
    expect(r.summary.increased).toBe(5);
  });
});
