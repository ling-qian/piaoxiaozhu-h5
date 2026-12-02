/**
 * 红票/贷项的回归。
 *
 * 锁住四条口径：
 *   1. 红票金额永远是负数（创建、改金额、迁移都要经过同一个函数）；
 *   2. 自动关联只在唯一候选时发生，多候选留给人选；
 *   3. 待收提醒按累计已收红票核销，解除后重新打开；
 *   4. 项目页汇总的未关联红票、逾期数、本月已收数按约定统计。
 */

import { describe, expect, it } from "vitest";

import type { InvoiceRecordRow } from "../db/types";
import {
  creditSummary,
  findCreditOriginal,
  linkRedRecord,
  loadCreditDetail,
  loadRedDetail,
  normalizeRedAmount,
  refreshCreditExpectation,
  unlinkRedRecord,
} from "./credit";

interface Prepared {
  sql: string;
  args: unknown[];
}

interface Step {
  first?: unknown;
  all?: unknown[];
}

/**
 * 按调用顺序返回结果的 D1 替身。
 *
 * 这些函数内部会连续发多条查询（原票 → 提醒 → 汇总），
 * 用顺序脚本比按 SQL 片段匹配更能暴露「查询顺序变了」。
 */
function scriptedDb(steps: Step[]) {
  const prepared: Prepared[] = [];
  let cursor = 0;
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
        async first() {
          return steps[cursor++]?.first ?? null;
        },
        async all() {
          return { results: steps[cursor++]?.all ?? [] };
        },
        async run() {
          return { meta: { changes: 1 } };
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

describe("normalizeRedAmount", () => {
  it("红票无论正负都存负数", () => {
    expect(normalizeRedAmount(100, "red")).toBe(-100);
    expect(normalizeRedAmount(-100, "red")).toBe(-100);
    expect(normalizeRedAmount(0, "red")).toBe(-0);
  });

  it("普通票原样返回", () => {
    expect(normalizeRedAmount(100, "normal")).toBe(100);
    expect(normalizeRedAmount(-100, "normal")).toBe(-100);
  });

  it("空值与非法数字返回 null", () => {
    expect(normalizeRedAmount(null, "red")).toBeNull();
    expect(normalizeRedAmount(undefined, "red")).toBeNull();
    expect(normalizeRedAmount(Number.NaN, "red")).toBeNull();
  });
});

describe("findCreditOriginal", () => {
  const hit = {
    id: "blue-1",
    project_id: "project-1",
    merchant_name: "Fresh Farm",
    amount: 100,
    invoice_date: "2026-11-01",
    created_at: "2026-11-01T00:00:00Z",
  };

  it("同商户、同绝对金额且唯一候选时自动关联", async () => {
    const { db, prepared } = scriptedDb([{ all: [hit] }]);
    const out = await findCreditOriginal(db, "user-1", {
      merchantName: "  fresh   farm ",
      amount: -100,
      invoiceDate: "2026-11-20",
      excludeId: "red-1",
    });

    expect(out?.id).toBe("blue-1");
    // 金额按绝对值匹配，日期窗口 ±90 天
    expect(prepared[0]!.args).toEqual([
      "user-1",
      "red-1",
      100,
      "2026-11-20",
      "-90 days",
      "2026-11-20",
      "+90 days",
    ]);
    expect(prepared[0]!.sql).toContain("COALESCE(invoice_status, 'normal') = 'normal'");
  });

  it("多个候选时不猜，返回 null 交给人工", async () => {
    const { db } = scriptedDb([
      {
        all: [hit, { ...hit, id: "blue-2", invoice_date: "2026-10-01" }],
      },
    ]);
    const out = await findCreditOriginal(db, "user-1", {
      merchantName: "Fresh Farm",
      amount: 100,
      invoiceDate: "2026-11-20",
      excludeId: "red-1",
    });

    expect(out).toBeNull();
  });

  it("商户名归一化后不一致的候选被过滤", async () => {
    const { db } = scriptedDb([{ all: [{ ...hit, merchant_name: "Other Shop" }] }]);
    const out = await findCreditOriginal(db, "user-1", {
      merchantName: "Fresh Farm",
      amount: 100,
      invoiceDate: "2026-11-20",
      excludeId: "red-1",
    });

    expect(out).toBeNull();
  });

  it("没有商户名、金额为零或为空时直接放弃，不查库", async () => {
    const { db, prepared } = scriptedDb([]);

    expect(
      await findCreditOriginal(db, "user-1", {
        merchantName: "  ",
        amount: 100,
        invoiceDate: "2026-11-20",
        excludeId: "red-1",
      })
    ).toBeNull();
    expect(
      await findCreditOriginal(db, "user-1", {
        merchantName: "Fresh Farm",
        amount: 0,
        invoiceDate: "2026-11-20",
        excludeId: "red-1",
      })
    ).toBeNull();
    expect(
      await findCreditOriginal(db, "user-1", {
        merchantName: "Fresh Farm",
        amount: null,
        invoiceDate: "2026-11-20",
        excludeId: "red-1",
      })
    ).toBeNull();
    expect(prepared).toHaveLength(0);
  });
});

describe("loadRedDetail", () => {
  const redRecord = {
    id: "red-1",
    user_id: "user-1",
    related_record_id: null,
  } as unknown as InvoiceRecordRow;

  it("没有关联原票时返回 null 且不查库", async () => {
    const { db, prepared } = scriptedDb([]);
    expect(await loadRedDetail(db, "user-1", redRecord)).toBeNull();
    expect(prepared).toHaveLength(0);
  });

  it("有关联时返回原票所在项目、日期与金额", async () => {
    const detail = {
      related_record_id: "blue-1",
      related_match: "auto_amount",
      related_project_id: "project-1",
      related_merchant_name: "Fresh Farm",
      related_invoice_date: "2026-11-01",
      related_amount: 100,
    };
    const { db, prepared } = scriptedDb([{ first: detail }]);
    const out = await loadRedDetail(db, "user-1", {
      ...redRecord,
      related_record_id: "blue-1",
    } as InvoiceRecordRow);

    expect(out).toEqual(detail);
    expect(prepared[0]!.sql).toContain("JOIN invoice_records o");
  });
});

describe("loadCreditDetail", () => {
  it("既没有提醒也没有已收红票时返回 null", async () => {
    const { db } = scriptedDb([{ first: null }, { all: [] }]);
    expect(await loadCreditDetail(db, "user-1", "blue-1")).toBeNull();
  });

  it("有提醒时返回预期、状态与累计已收金额", async () => {
    const { db } = scriptedDb([
      {
        first: {
          id: "exp-1",
          expected_amount: 100,
          expected_date: "2026-12-20",
          status: "open",
          note: "等供应商红冲",
        },
      },
      { all: [{ id: "red-1", amount: -40, invoice_date: "2026-12-01", created_at: "x" }] },
    ]);

    const out = await loadCreditDetail(db, "user-1", "blue-1");
    expect(out).toMatchObject({
      expectation_id: "exp-1",
      expected_amount: 100,
      status: "open",
      received_amount: 40,
    });
    expect(out!.linked).toHaveLength(1);
  });

  it("没有提醒但已有红票时视为已收", async () => {
    const { db } = scriptedDb([
      { first: null },
      { all: [{ id: "red-1", amount: -100, invoice_date: "2026-12-01", created_at: "x" }] },
    ]);

    const out = await loadCreditDetail(db, "user-1", "blue-1");
    expect(out).toMatchObject({ expectation_id: "", status: "received", received_amount: 100 });
  });
});

describe("refreshCreditExpectation", () => {
  it("没有提醒时什么都不做", async () => {
    const { db, prepared } = scriptedDb([{ first: null }]);
    await refreshCreditExpectation(db, "user-1", "blue-1");
    expect(prepared).toHaveLength(1);
  });

  it("累计已收达到预期时标记 received", async () => {
    const { db, prepared } = scriptedDb([
      { first: { id: "exp-1", expected_amount: 100, status: "open" } },
      { first: { received: 100 } },
    ]);
    await refreshCreditExpectation(db, "user-1", "blue-1");

    const update = prepared.find((p) => p.sql.includes("UPDATE credit_expectations"));
    expect(update).toBeDefined();
    expect(update!.args[0]).toBe("received");
    expect(update!.args.at(-1)).toBe("exp-1");
  });

  it("部分核销保持 open", async () => {
    const { db, prepared } = scriptedDb([
      { first: { id: "exp-1", expected_amount: 100, status: "open" } },
      { first: { received: 40 } },
    ]);
    await refreshCreditExpectation(db, "user-1", "blue-1");

    expect(prepared.some((p) => p.sql.includes("UPDATE credit_expectations"))).toBe(false);
  });

  it("未填预期金额时，只要收到红票就算已收", async () => {
    const { db, prepared } = scriptedDb([
      { first: { id: "exp-1", expected_amount: null, status: "open" } },
      { first: { received: 1 } },
    ]);
    await refreshCreditExpectation(db, "user-1", "blue-1");

    const update = prepared.find((p) => p.sql.includes("UPDATE credit_expectations"));
    expect(update!.args[0]).toBe("received");
  });
});

describe("linkRedRecord", () => {
  it("红票不能关联自己", async () => {
    const { db, prepared } = scriptedDb([]);
    expect(await linkRedRecord(db, "user-1", "same", "same")).toBe(false);
    expect(prepared).toHaveLength(0);
  });

  it("非红票、别人的票或原票本身就是红票时拒绝", async () => {
    expect(
      await linkRedRecord(
        scriptedDb([{ first: { id: "red-1", invoice_status: "normal" } }]).db,
        "user-1",
        "red-1",
        "blue-1"
      )
    ).toBe(false);

    expect(
      await linkRedRecord(
        scriptedDb([{ first: null }]).db,
        "user-1",
        "red-1",
        "blue-1"
      )
    ).toBe(false);

    expect(
      await linkRedRecord(
        scriptedDb([
          { first: { id: "red-1", invoice_status: "red" } },
          { first: { id: "red-2", invoice_status: "red" } },
        ]).db,
        "user-1",
        "red-1",
        "red-2"
      )
    ).toBe(false);
  });

  it("关联成功写 manual，并刷新原票的待收提醒", async () => {
    const { db, prepared } = scriptedDb([
      { first: { id: "red-1", invoice_status: "red" } },
      { first: { id: "blue-1", invoice_status: "normal" } },
      { first: { id: "exp-1", expected_amount: 100, status: "open" } },
      { first: { received: 100 } },
    ]);

    expect(await linkRedRecord(db, "user-1", "red-1", "blue-1")).toBe(true);

    const link = prepared.find((p) => p.sql.includes("related_match = 'manual'"));
    expect(link).toBeDefined();
    expect(link!.args.slice(0, 1)).toEqual(["blue-1"]);
    expect(link!.args.at(-1)).toBe("user-1");

    const refresh = prepared.find((p) => p.sql.includes("UPDATE credit_expectations"));
    expect(refresh!.args[0]).toBe("received");
  });
});

describe("unlinkRedRecord", () => {
  it("红票不存在时返回 false", async () => {
    const { db } = scriptedDb([{ first: null }]);
    expect(await unlinkRedRecord(db, "user-1", "red-1")).toBe(false);
  });

  it("解除关联后重新打开原票的待收提醒", async () => {
    const { db, prepared } = scriptedDb([
      { first: { id: "red-1", related_record_id: "blue-1" } },
      { first: { id: "exp-1", expected_amount: 100, status: "received" } },
      { first: { received: 0 } },
    ]);

    expect(await unlinkRedRecord(db, "user-1", "red-1")).toBe(true);

    const clear = prepared.find((p) => p.sql.includes("related_record_id = NULL"));
    expect(clear).toBeDefined();

    const refresh = prepared.find((p) => p.sql.includes("UPDATE credit_expectations"));
    expect(refresh!.args[0]).toBe("open");
  });
});

describe("creditSummary", () => {
  it("汇总未关联红票、待收与逾期，并转成数字", async () => {
    const { db, prepared } = scriptedDb([
      {
        all: [
          {
            id: "red-1",
            merchant_name: "Fresh Farm",
            amount: -100,
            invoice_date: "2026-11-20",
            created_at: "x",
          },
        ],
      },
      { first: { n: 1 } },
      {
        all: [
          {
            id: "exp-1",
            record_id: "blue-1",
            merchant_name: "Metro",
            expected_amount: 50,
            expected_date: "2020-01-01",
            received_amount: null,
          },
        ],
      },
      { first: { n: 1, overdue: 1 } },
      { first: { n: 2 } },
    ]);

    const out = await creditSummary(db, "user-1", "project-1", "2026-12");

    expect(out.unmatched_count).toBe(1);
    expect(out.unmatched_red).toHaveLength(1);
    expect(out.open_count).toBe(1);
    expect(out.overdue_count).toBe(1);
    expect(out.received_month_count).toBe(2);
    // SUM 子查询没有行时是 null，接口不能把它直接透出
    expect(out.open_expectations[0]!.received_amount).toBe(0);
    expect(out.open_expectations[0]!.overdue).toBe(true);
    expect(prepared.filter((p) => p.sql.includes("invoice_status = 'red'")).length).toBeGreaterThan(0);
  });
});
