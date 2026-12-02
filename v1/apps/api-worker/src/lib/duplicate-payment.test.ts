/**
 * 重复付款检测的回归。
 *
 * 规则只有一条，但边界多：同供应商归一、金额精确到分、30 天窗口、
 * 周期账单排除、已被发票号占用的记录不再计数。改任何一条都先跑这里。
 */

import { describe, expect, it } from "vitest";

import { findDuplicatePayments, type PaymentCandidate } from "./duplicate-payment";

function pay(overrides: Partial<PaymentCandidate> = {}): PaymentCandidate {
  return {
    id: "p1",
    direction: "out",
    amount: 120,
    invoice_date: "2026-10-01",
    merchant_name: "Pacific Produce",
    category_l1: "食材",
    ...overrides,
  };
}

describe("findDuplicatePayments", () => {
  it("同供应商、同金额、30 天内报一组", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", invoice_date: "2026-10-01" }),
      pay({ id: "b", invoice_date: "2026-10-20" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.records.map((r) => r.id)).toEqual(["a", "b"]);
    expect(groups[0]!.unit_cents).toBe(12000);
    expect(groups[0]!.merchant).toBe("Pacific Produce");
  });

  it("供应商名大小写与空白不同仍算同一家", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", merchant_name: "  PACIFIC   Produce " }),
      pay({ id: "b", merchant_name: "pacific produce" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.merchant).toBe("PACIFIC Produce");
  });

  it("刚好 30 天算，31 天不算", () => {
    const within = findDuplicatePayments([
      pay({ id: "a", invoice_date: "2026-10-01" }),
      pay({ id: "b", invoice_date: "2026-10-31" }),
    ]);
    expect(within).toHaveLength(1);

    const beyond = findDuplicatePayments([
      pay({ id: "a", invoice_date: "2026-09-01" }),
      pay({ id: "b", invoice_date: "2026-10-02" }),
    ]);
    expect(beyond).toHaveLength(0);
  });

  it("金额差一分就不算同一笔", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", amount: 120 }),
      pay({ id: "b", amount: 120.01 }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("红票是抵扣，不参与重复付款", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", amount: 120 }),
      pay({ id: "b", amount: 120, invoice_status: "red" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("人工放行的记录不参与重复付款", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a" }),
      pay({ id: "b", duplicate_released_at: "2026-10-10T00:00:00Z" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("只报支出，收入不参与", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", direction: "income" }),
      pay({ id: "b", direction: "income" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("房租、工资、水电、平台佣金这类周期账单不报", () => {
    for (const category of ["房租", "工资", "水电", "水电燃气", "平台佣金", "Rent", "Payroll"]) {
      const groups = findDuplicatePayments([
        pay({ id: "a", category_l1: category }),
        pay({ id: "b", category_l1: category }),
      ]);
      expect(groups, category).toHaveLength(0);
    }
  });

  it("没有日期、没有商户、金额为 0 的记录跳过", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", invoice_date: null }),
      pay({ id: "b", invoice_date: null }),
      pay({ id: "c", merchant_name: "  " }),
      pay({ id: "d", merchant_name: null }),
      pay({ id: "e", amount: 0 }),
      pay({ id: "f", amount: 0 }),
      pay({ id: "g", invoice_date: "2026-02-31" }),
      pay({ id: "h", invoice_date: "2026-02-31" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("已按发票号报过的记录不再计数", () => {
    const records = [pay({ id: "a" }), pay({ id: "b" })];
    expect(findDuplicatePayments(records, new Set(["a", "b"]))).toHaveLength(0);
    expect(findDuplicatePayments(records, new Set(["a"]))).toHaveLength(0);
  });

  it("相隔太远时按 30 天切簇，不会把整组串起来", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", invoice_date: "2026-01-01" }),
      pay({ id: "b", invoice_date: "2026-01-20" }),
      pay({ id: "c", invoice_date: "2026-03-01" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.records.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("同一天的多笔也报，时间按日期升序", () => {
    const groups = findDuplicatePayments([
      pay({ id: "b", invoice_date: "2026-10-05" }),
      pay({ id: "a", invoice_date: "2026-10-05" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.records).toHaveLength(2);
  });

  it("涉及金额大的组排在前面", () => {
    const groups = findDuplicatePayments([
      pay({ id: "a", merchant_name: "Small", amount: 10 }),
      pay({ id: "b", merchant_name: "Small", amount: 10 }),
      pay({ id: "c", merchant_name: "Big", amount: 500 }),
      pay({ id: "d", merchant_name: "Big", amount: 500 }),
    ]);
    expect(groups.map((g) => g.merchant)).toEqual(["Big", "Small"]);
  });
});
