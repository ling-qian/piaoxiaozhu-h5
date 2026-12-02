/**
 * 复核队列的回归。
 *
 * 锁住四条口径：
 *   1. 原因判定与展示顺序稳定，同一条记录可命中多个原因；
 *   2. 手工录入（confidence 为空）不参与低置信度判断；
 *   3. 队列计数与列表使用同一套未处理条件；
 *   4. 批量动作只改 review_status，不碰金额，且最多 200 条。
 */

import { describe, expect, it } from "vitest";

import {
  LOW_CONFIDENCE_THRESHOLD,
  bulkReviewRecords,
  loadReviewQueue,
  reviewReasons,
  reviewStatusOf,
} from "./review";

interface Prepared {
  sql: string;
  args: unknown[];
}

interface Step {
  first?: unknown;
  all?: unknown[];
}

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
          return { meta: { changes: 2 } };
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

const base = {
  confidence: 0.92,
  amount: 120,
  merchant_name: "Fresh Farm",
  invoice_date: "2026-11-01",
};

describe("reviewReasons", () => {
  it("字段齐全且置信度高时不进队列", () => {
    expect(reviewReasons(base)).toEqual([]);
  });

  it("置信度低于阈值才算低置信度，等于阈值不算", () => {
    expect(reviewReasons({ ...base, confidence: 0.74 })).toEqual(["low_confidence"]);
    expect(reviewReasons({ ...base, confidence: LOW_CONFIDENCE_THRESHOLD })).toEqual([]);
    // 手工录入没有置信度，不参与判断
    expect(reviewReasons({ ...base, confidence: null })).toEqual([]);
  });

  it("缺字段按金额、供应商、日期顺序排列", () => {
    expect(
      reviewReasons({ ...base, amount: null, merchant_name: "  ", invoice_date: "" })
    ).toEqual(["missing_amount", "missing_merchant", "missing_date"]);
  });

  it("非票据、疑似重复、红票未关联各自独立", () => {
    expect(reviewReasons({ ...base, is_invoice: 0 })).toEqual(["non_invoice"]);
    expect(reviewReasons({ ...base, duplicate_of: "dup-1" })).toEqual([
      "suspected_duplicate",
    ]);
    // 人工放行后不再算疑似重复
    expect(
      reviewReasons({
        ...base,
        duplicate_of: "dup-1",
        duplicate_released_at: "2026-12-01T00:00:00Z",
      })
    ).toEqual([]);
    expect(
      reviewReasons({ ...base, invoice_status: "red", related_record_id: null })
    ).toEqual(["unmatched_red"]);
    expect(
      reviewReasons({ ...base, invoice_status: "red", related_record_id: "blue-1" })
    ).toEqual([]);
  });

  it("一条记录可以同时命中多个原因", () => {
    expect(
      reviewReasons({
        confidence: 0.2,
        amount: null,
        merchant_name: null,
        invoice_date: null,
        is_invoice: 0,
        duplicate_of: "dup-1",
        invoice_status: "red",
        related_record_id: null,
      })
    ).toEqual([
      "low_confidence",
      "missing_amount",
      "missing_merchant",
      "missing_date",
      "non_invoice",
      "suspected_duplicate",
      "unmatched_red",
    ]);
  });
});

describe("loadReviewQueue", () => {
  const row = {
    id: "record-1",
    project_id: "project-1",
    merchant_name: "Shop",
    amount: null,
    invoice_date: "2026-11-01",
    direction: "out",
    confidence: 0.5,
    reason: null,
    duplicate_of: null,
    duplicate_match: null,
    duplicate_project_name: null,
    duplicate_created_at: null,
    invoice_status: "normal",
    related_record_id: null,
    is_invoice: 1,
    created_at: "2026-11-01T00:00:00Z",
  };

  it("计数与列表共用未处理条件，并给每条记录补上原因", async () => {
    const { db, prepared } = scriptedDb([
      {
        first: {
          total: 2,
          low_confidence: 1,
          missing_amount: 1,
          missing_merchant: 0,
          missing_date: 0,
          non_invoice: 0,
          suspected_duplicate: 0,
          unmatched_red: 0,
        },
      },
      { all: [row] },
    ]);

    const out = await loadReviewQueue(db, "user-1", "project-1", 50);

    expect(out.total).toBe(2);
    expect(out.counts).toEqual({
      low_confidence: 1,
      missing_amount: 1,
      missing_merchant: 0,
      missing_date: 0,
      non_invoice: 0,
      suspected_duplicate: 0,
      unmatched_red: 0,
    });
    expect(out.items).toHaveLength(1);
    expect(out.items[0]!.reasons).toEqual(["low_confidence", "missing_amount"]);

    // 两条 SQL 都带 pending 条件与阈值；列表的 limit 原样传入
    expect(prepared[0]!.sql).toContain("COALESCE(r.review_status, 'pending') = 'pending'");
    expect(prepared[0]!.args).toEqual([
      LOW_CONFIDENCE_THRESHOLD,
      "user-1",
      "project-1",
      LOW_CONFIDENCE_THRESHOLD,
    ]);
    expect(prepared[1]!.args).toEqual([
      "user-1",
      "project-1",
      LOW_CONFIDENCE_THRESHOLD,
      50,
    ]);
  });

  it("limit 会夹到 1–500", async () => {
    const { db, prepared } = scriptedDb([{ first: null }, { all: [] }]);
    await loadReviewQueue(db, "user-1", "project-1", 0);
    expect(prepared[1]!.args[3]).toBe(1);

    const second = scriptedDb([{ first: null }, { all: [] }]);
    await loadReviewQueue(second.db, "user-1", "project-1", 999);
    expect(second.prepared[1]!.args[3]).toBe(500);
  });
});

describe("bulkReviewRecords", () => {
  it("没有 id 时不发 SQL", async () => {
    const { db, prepared } = scriptedDb([]);
    expect(await bulkReviewRecords(db, "user-1", "project-1", [], "confirm", "now")).toBe(0);
    expect(prepared).toHaveLength(0);
  });

  it("去重后按动作写入 confirmed / ignored", async () => {
    const { db, prepared } = scriptedDb([]);
    await bulkReviewRecords(
      db,
      "user-1",
      "project-1",
      ["id-1", "id-1", "id-2"],
      "ignore",
      "2026-12-02T00:00:00Z"
    );

    expect(prepared).toHaveLength(1);
    expect(prepared[0]!.args).toEqual([
      "ignored",
      "2026-12-02T00:00:00Z",
      "2026-12-02T00:00:00Z",
      "user-1",
      "project-1",
      "id-1",
      "id-2",
    ]);
    // 只改复核状态，不影响金额
    expect(prepared[0]!.sql).not.toContain("amount");
  });

  it("最多处理 200 条", async () => {
    const ids = Array.from({ length: 205 }, (_, i) => `id-${i}`);
    const { db, prepared } = scriptedDb([]);
    await bulkReviewRecords(db, "user-1", "project-1", ids, "confirm", "now");

    expect(prepared[0]!.args).toHaveLength(205);
    expect(prepared[0]!.sql.split("?").length - 1).toBe(205);
  });
});

describe("reviewStatusOf", () => {
  it("老数据没有字段时按 pending 处理", () => {
    expect(reviewStatusOf({})).toBe("pending");
    expect(reviewStatusOf({ review_status: "ignored" })).toBe("ignored");
  });
});
