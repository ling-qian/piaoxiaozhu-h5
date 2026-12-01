/**
 * 待补票据聚合的回归。
 *
 * 口径必须与交付包的 missing_invoice 一致：支出、没有发票号、没有文件。
 * 这里连「收入不算」「有文件不算」一起锁住，避免哪天改了一边忘了另一边。
 */

import { describe, expect, it } from "vitest";

import type { PackRecord } from "./pack";
import { buildOutstanding } from "./outstanding";

function rec(over: Partial<PackRecord> & { id: string }): PackRecord {
  return {
    direction: "out",
    amount: 100,
    tax_amount: null,
    invoice_date: "2026-11-10",
    merchant_name: "Sysco",
    category_l1: "食材采购",
    category_l2: null,
    invoice_no: null,
    invoice_code: null,
    file_id: null,
    reason: null,
    ...over,
  };
}

describe("buildOutstanding", () => {
  it("只收支出、且既无发票号也无文件的记录", () => {
    const out = buildOutstanding(
      [
        rec({ id: "a" }),
        rec({ id: "b", direction: "income" }),
        rec({ id: "c", file_id: "file-1" }),
        rec({ id: "d", invoice_no: "1234" }),
        rec({ id: "e", invoice_code: "CODE" }),
      ],
      "USD"
    );

    expect(out.total_count).toBe(1);
    expect(out.total_amount).toBe(100);
    expect(out.months).toHaveLength(1);
    expect(out.months[0]!.month).toBe("2026-11");
  });

  it("按月份倒序汇总，并按供应商拆分金额", () => {
    const out = buildOutstanding(
      [
        rec({ id: "a", amount: 30, invoice_date: "2026-10-02", merchant_name: "Sysco" }),
        rec({ id: "b", amount: 50, invoice_date: "2026-10-20", merchant_name: "Metro" }),
        rec({ id: "c", amount: 20, invoice_date: "2026-11-01", merchant_name: "Sysco" }),
      ],
      "USD"
    );

    expect(out.total_count).toBe(3);
    expect(out.total_amount).toBe(100);
    expect(out.months.map((m) => m.month)).toEqual(["2026-11", "2026-10"]);

    const october = out.months[1]!;
    expect(october.count).toBe(2);
    expect(october.amount).toBe(80);
    expect(october.suppliers[0]).toEqual({ name: "Metro", count: 1, amount: 50 });
    expect(october.suppliers[1]).toEqual({ name: "Sysco", count: 1, amount: 30 });
  });

  it("没有日期的记录单独一组，永远排在最后", () => {
    const out = buildOutstanding(
      [
        rec({ id: "a", invoice_date: null }),
        rec({ id: "b", invoice_date: "2026-11-01" }),
      ],
      "USD"
    );

    expect(out.months.map((m) => m.month)).toEqual(["2026-11", null]);
  });

  it("未填供应商归一成 null，不产生空字符串分组", () => {
    const out = buildOutstanding(
      [
        rec({ id: "a", merchant_name: "  " }),
        rec({ id: "b", merchant_name: null }),
      ],
      "USD"
    );

    expect(out.months[0]!.suppliers).toEqual([{ name: null, count: 2, amount: 200 }]);
  });

  it("超过上限时总数仍按全量，明细标记 truncated", () => {
    const records = Array.from({ length: 5 }, (_, i) => rec({ id: `r${i}`, amount: 10 }));
    const out = buildOutstanding(records, "USD", 2);

    expect(out.total_count).toBe(5);
    expect(out.total_amount).toBe(50);
    expect(out.truncated).toBe(true);
    expect(out.months[0]!.count).toBe(2);
  });
});
