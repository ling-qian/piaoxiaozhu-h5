/**
 * 月度交付包的回归。
 *
 * 这些断言就是会计会看的几个数字：汇总只算本月、分类占比、三类异常、
 * 明细 CSV 的转义。改动阈值或字段时先跑这里。
 */

import { describe, expect, it } from "vitest";

import { buildPack, isMonthKey, previousMonth, renderPackCsv, type PackRecord } from "./pack";

function rec(overrides: Partial<PackRecord>): PackRecord {
  return {
    id: "r1",
    direction: "out",
    amount: 10,
    tax_amount: null,
    invoice_date: "2026-10-05",
    merchant_name: "Sysco",
    category_l1: "食材",
    category_l2: null,
    invoice_no: null,
    invoice_code: null,
    file_id: "f1",
    reason: null,
    ...overrides,
  };
}

describe("buildPack", () => {
  it("汇总只统计本月，未跨月混入", () => {
    const records = [
      rec({ id: "a", direction: "income", amount: 1000, file_id: null }),
      rec({ id: "b", amount: 200 }),
      rec({ id: "c", amount: 50, invoice_date: "2026-09-30" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.summary.record_count).toBe(2);
    expect(pack.summary.income).toBe(1000);
    expect(pack.summary.expense).toBe(200);
    expect(pack.summary.net).toBe(800);
  });

  it("分类小计按金额降序，占比合计接近 100", () => {
    const records = [
      rec({ id: "a", amount: 100, category_l1: "食材" }),
      rec({ id: "b", amount: 40, category_l1: "房租" }),
      rec({ id: "c", amount: 60, category_l1: "工资" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.categories.map((c) => c.name)).toEqual(["食材", "工资", "房租"]);
    expect(pack.categories[0]!.amount).toBe(100);
    expect(pack.categories.reduce((sum, c) => sum + c.share, 0)).toBeCloseTo(100, 1);
  });

  it("同一发票号出现两次报重复，定级 high", () => {
    const records = [
      rec({ id: "a", amount: 30, invoice_no: "12345678" }),
      rec({ id: "b", amount: 30, invoice_no: "12345678" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    const dup = pack.exceptions.find((e) => e.code === "duplicate_invoice_no");
    expect(dup).toBeDefined();
    expect(dup!.severity).toBe("high");
    expect(dup!.count).toBe(2);
    expect(dup!.amount).toBe(60);
    expect(dup!.label).toBe("12345678");
  });

  it("同供应商同金额 30 天内报重复付款，定级 medium", () => {
    const records = [
      rec({ id: "a", amount: 120, merchant_name: "Pacific Produce", invoice_date: "2026-10-01" }),
      rec({ id: "b", amount: 120, merchant_name: "pacific produce", invoice_date: "2026-10-18" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    const dup = pack.exceptions.find((e) => e.code === "duplicate_payment");
    expect(dup).toBeDefined();
    expect(dup!.severity).toBe("medium");
    expect(dup!.count).toBe(2);
    expect(dup!.amount).toBe(240);
    expect(dup!.label).toBe("Pacific Produce");
  });

  it("跨月配对也能报：本月只有一笔，但 30 天内还有上月的一笔", () => {
    const records = [
      rec({ id: "a", amount: 120, merchant_name: "Pacific Produce", invoice_date: "2026-09-30" }),
      rec({ id: "b", amount: 120, merchant_name: "Pacific Produce", invoice_date: "2026-10-02" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    const dup = pack.exceptions.find((e) => e.code === "duplicate_payment");
    expect(dup).toBeDefined();
    expect(dup!.count).toBe(2);
    expect(dup!.amount).toBe(240);
  });

  it("整组都在上个月的重复付款不会在本月再次出现", () => {
    const records = [
      rec({ id: "a", invoice_date: "2026-09-10" }),
      rec({ id: "b", invoice_date: "2026-09-20" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.exceptions.some((e) => e.code === "duplicate_payment")).toBe(false);
  });

  it("已按同一发票号报过的记录不再计为重复付款", () => {
    const records = [
      rec({ id: "a", amount: 30, invoice_no: "12345678" }),
      rec({ id: "b", amount: 30, invoice_no: "12345678" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.exceptions.some((e) => e.code === "duplicate_invoice_no")).toBe(true);
    expect(pack.exceptions.some((e) => e.code === "duplicate_payment")).toBe(false);
  });

  it("人工放行的记录不再报重复发票号与重复付款", () => {
    const records = [
      rec({ id: "a", amount: 30, invoice_no: "12345678" }),
      rec({
        id: "b",
        amount: 30,
        invoice_no: "12345678",
        duplicate_released_at: "2026-10-20T00:00:00Z",
      }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.exceptions.some((e) => e.code === "duplicate_invoice_no")).toBe(false);
    expect(pack.exceptions.some((e) => e.code === "duplicate_payment")).toBe(false);
  });

  it("没有发票号也没有文件的支出算缺票，有文件的不算", () => {
    const records = [
      rec({ id: "a", amount: 20, invoice_no: null, invoice_code: null, file_id: null }),
      rec({ id: "b", amount: 20, invoice_no: null, invoice_code: null, file_id: "f9" }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    const missing = pack.exceptions.find((e) => e.code === "missing_invoice");
    expect(missing).toBeDefined();
    expect(missing!.count).toBe(1);
    expect(missing!.records[0]!.id).toBe("a");
  });

  it("红票不算缺票，也不参与重复付款", () => {
    const records = [
      rec({ id: "a", amount: -20, invoice_no: null, file_id: null, invoice_status: "red" }),
      rec({
        id: "b",
        amount: 120,
        merchant_name: "Pacific Produce",
        invoice_date: "2026-10-01",
      }),
      rec({
        id: "c",
        amount: 120,
        merchant_name: "Pacific Produce",
        invoice_date: "2026-10-02",
        invoice_status: "red",
      }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.exceptions.some((e) => e.code === "missing_invoice")).toBe(false);
    expect(pack.exceptions.some((e) => e.code === "duplicate_payment")).toBe(false);
  });

  it("样本不足 5 笔时不报金额离群", () => {
    const records = [
      rec({ id: "a", amount: 10 }),
      rec({ id: "b", amount: 12 }),
      rec({ id: "c", amount: 11 }),
      rec({ id: "d", amount: 900 }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");
    expect(pack.exceptions.some((e) => e.code === "amount_outlier")).toBe(false);
  });

  it("样本足够时，远超中位数的金额报离群并带倍数", () => {
    // 样本太少时标准差会被离群值自己抬高，触发不了 2.5σ 条件——
    // 这是刻意保守的设计，所以这里用 20 笔正常记录衬托 1 笔离群。
    const records = [
      ...Array.from({ length: 20 }, (_, i) =>
        rec({ id: `n${i}`, amount: 10 + (i % 4) })
      ),
      rec({ id: "f", amount: 900 }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    const outlier = pack.exceptions.find((e) => e.code === "amount_outlier");
    expect(outlier).toBeDefined();
    expect(outlier!.amount).toBe(900);
    expect(outlier!.label).toBe("食材");
    expect(outlier!.ratio).toBeGreaterThan(3);
  });

  it("没有日期的记录单独报出来，不进本月汇总", () => {
    const records = [
      rec({ id: "a", amount: 10 }),
      rec({ id: "b", amount: 30, invoice_date: null }),
    ];
    const pack = buildPack(records, "2026-10", "2026-11-01T00:00:00Z");

    expect(pack.summary.record_count).toBe(1);
    const undated = pack.exceptions.find((e) => e.code === "missing_date");
    expect(undated).toBeDefined();
    expect(undated!.count).toBe(1);
  });
});

describe("renderPackCsv", () => {
  it("带 BOM，金额两位小数，不含货币符号", () => {
    const csv = renderPackCsv([rec({ amount: 12.5 })], "2026-10");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("12.50");
    expect(csv).not.toContain("¥");
  });

  it("含逗号、引号、换行的字段被正确转义", () => {
    const csv = renderPackCsv(
      [rec({ merchant_name: 'A, B "quoted"', reason: "line1\nline2" })],
      "2026-10"
    );
    expect(csv).toContain('"A, B ""quoted"""');
    expect(csv).toContain('"line1\nline2"');
  });

  it("商品名写入 Item 列", () => {
    const csv = renderPackCsv([rec({ item_name: "鸡蛋 30枚" })], "2026-10");
    const [header = "", row = ""] = csv.replace("\uFEFF", "").trim().split("\r\n");

    expect(header.endsWith(",Item")).toBe(true);
    // 最后一列就是 item_name，不从 Note（reason）反推
    expect(row.endsWith("鸡蛋 30枚")).toBe(true);
  });

  it("只导出本月记录", () => {
    const csv = renderPackCsv(
      [rec({ id: "a" }), rec({ id: "b", invoice_date: "2026-09-01", merchant_name: "Old" })],
      "2026-10"
    );
    expect(csv).not.toContain("Old");
  });
});

describe("month helpers", () => {
  it("只接受 YYYY-MM", () => {
    expect(isMonthKey("2026-10")).toBe(true);
    expect(isMonthKey("2026-1")).toBe(false);
    expect(isMonthKey("2026-13")).toBe(true); // 格式对即可，月份范围由输入控件约束
  });

  it("默认月份是上个月", () => {
    expect(previousMonth(new Date("2026-01-15T00:00:00Z"))).toBe("2025-12");
    expect(previousMonth(new Date("2026-11-01T00:00:00Z"))).toBe("2026-10");
  });
});
