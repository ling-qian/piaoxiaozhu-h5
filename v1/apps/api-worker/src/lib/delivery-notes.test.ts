/**
 * 送货/退货/补送勾稽的回归。
 *
 * 锁住四条口径：
 *   1. 商品名归一后大小写、全角、连续空白不影响匹配；
 *   2. 自动匹配只在唯一候选时发生，多候选留人工；
 *   3. 数量不同的唯一候选标 mismatch，不直接算匹配；
 *   4. 退货只能关联红票，送货/补送只能关联普通票，且必须同项目。
 */

import { describe, expect, it, vi } from "vitest";

import {
  MAX_DELIVERY_LINES,
  chooseInvoiceLine,
  createDeliveryNote,
  linkDeliveryLine,
  normalizeDeliveryLine,
  normalizeDeliveryLines,
  normalizeItemName,
  rematchAfterInvoice,
  type DeliveryLineDraft,
  type InvoiceLineCandidate,
} from "./delivery-notes";

interface Prepared {
  sql: string;
  args: unknown[];
}

interface Step {
  first?: unknown;
  all?: unknown[];
}

function scriptedDb(steps: Step[] = []) {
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

const note = { merchantName: "Fresh Farm", quantity: null };

function candidate(over: Partial<InvoiceLineCandidate>): InvoiceLineCandidate {
  return {
    id: "line-1",
    record_id: "record-1",
    merchant_name: "Fresh Farm",
    item_name: "Tomato",
    quantity: 2,
    unit: "kg",
    amount: 10,
    invoice_date: "2026-11-01",
    ...over,
  };
}

describe("normalizeItemName", () => {
  it("统一全角、大小写与连续空白", () => {
    expect(normalizeItemName("  Fresh   FARM ")).toBe("fresh farm");
    expect(normalizeItemName("ＴＯＭＡＴＯ")).toBe("tomato");
    expect(normalizeItemName("")).toBeNull();
    expect(normalizeItemName(null)).toBeNull();
  });
});

describe("normalizeDeliveryLine", () => {
  it("商品名必填", () => {
    expect(normalizeDeliveryLine({ quantity: 1, amount: 10 })).toBeNull();
    expect(normalizeDeliveryLine(null)).toBeNull();
  });

  it("数量与金额都没有时丢弃", () => {
    expect(normalizeDeliveryLine({ item_name: "Tomato" })).toBeNull();
    expect(normalizeDeliveryLine({ item_name: "Tomato", quantity: 0 })).toBeNull();
  });

  it("单价 × 数量补金额，金额 / 数量补单价", () => {
    expect(
      normalizeDeliveryLine({ item_name: "Tomato", quantity: 2, unit_price: 2.5 })
    ).toMatchObject({ quantity: 2, unitPrice: 2.5, amount: 5 });

    expect(
      normalizeDeliveryLine({ item_name: "Tomato", quantity: 2, amount: 5 })
    ).toMatchObject({ quantity: 2, unitPrice: 2.5, amount: 5 });
  });

  it("字符串数字也能读", () => {
    expect(
      normalizeDeliveryLine({ item_name: "Tomato", quantity: "2", amount: "10" })
    ).toMatchObject({ quantity: 2, amount: 10 });
  });

  it("空字符串数值按缺失处理", () => {
    expect(
      normalizeDeliveryLine({ item_name: "Tomato", quantity: "", amount: "10" })
    ).toMatchObject({ quantity: null, amount: 10 });
  });
});

describe("normalizeDeliveryLines", () => {
  it("非数组返回空", () => {
    expect(normalizeDeliveryLines("nope")).toEqual([]);
  });

  it("最多保留 60 行", () => {
    const raw = Array.from({ length: 80 }, (_, i) => ({
      item_name: `Item ${i}`,
      quantity: 1,
    }));
    expect(normalizeDeliveryLines(raw)).toHaveLength(MAX_DELIVERY_LINES);
  });

  it("跳过无效行，保留顺序", () => {
    const out = normalizeDeliveryLines([
      { item_name: "A", quantity: 1 },
      { quantity: 2 },
      { item_name: "B", amount: 3 },
    ]);
    expect(out.map((l) => l.itemName)).toEqual(["A", "B"]);
  });
});

describe("chooseInvoiceLine", () => {
  const line: DeliveryLineDraft = {
    itemName: "tomato",
    quantity: 2,
    unit: "kg",
    unitPrice: 5,
    amount: 10,
  };

  it("供应商或商品名对不上不匹配", () => {
    expect(chooseInvoiceLine(line, null, [candidate({})])).toBeNull();
    expect(
      chooseInvoiceLine(line, "Other Farm", [candidate({})])
    ).toBeNull();
    expect(
      chooseInvoiceLine(line, "Fresh Farm", [candidate({ item_name: "Potato" })])
    ).toBeNull();
  });

  it("唯一且数量一致时匹配", () => {
    const hit = chooseInvoiceLine(line, " fresh   farm ", [candidate({})]);
    expect(hit?.candidate.id).toBe("line-1");
    expect(hit?.status).toBe("matched");
  });

  it("多个同数量候选时留空，避免月度同款连错", () => {
    const hit = chooseInvoiceLine(line, note.merchantName, [
      candidate({ id: "a" }),
      candidate({ id: "b" }),
    ]);
    expect(hit).toBeNull();
  });

  it("唯一候选但数量不同标 mismatch", () => {
    const hit = chooseInvoiceLine(line, note.merchantName, [candidate({ quantity: 3 })]);
    expect(hit?.status).toBe("mismatch");
  });

  it("多候选里只有一个数量一致时选它", () => {
    const hit = chooseInvoiceLine(line, note.merchantName, [
      candidate({ id: "a", quantity: 3 }),
      candidate({ id: "b", quantity: 2 }),
    ]);
    expect(hit?.candidate.id).toBe("b");
    expect(hit?.status).toBe("matched");
  });

  it("任一方数量为空时，唯一候选按匹配处理", () => {
    const hit = chooseInvoiceLine(
      { ...line, quantity: null },
      note.merchantName,
      [candidate({ quantity: null })]
    );
    expect(hit?.status).toBe("matched");
  });
});

describe("createDeliveryNote", () => {
  it("先写单据，再按登记顺序写行项目", async () => {
    const { db, prepared } = scriptedDb();
    const out = await createDeliveryNote(db, {
      userId: "user-1",
      projectId: "project-1",
      kind: "delivery",
      merchantName: "Fresh Farm",
      noteNo: "D-1",
      noteDate: "2026-12-01",
      amount: 15,
      note: null,
      lines: [
        { itemName: "Tomato", quantity: 2, unit: "kg", unitPrice: 5, amount: 10 },
        { itemName: "Potato", quantity: 1, unit: null, unitPrice: 5, amount: 5 },
      ],
    });

    expect(out.lineCount).toBe(2);
    expect(prepared).toHaveLength(3);
    expect(prepared[0]!.sql).toContain("INSERT INTO delivery_notes");
    expect(prepared[0]!.args[3]).toBe("delivery");
    expect(prepared[1]!.sql).toContain("INSERT INTO delivery_note_lines");
    expect(prepared[1]!.args.slice(4, 6)).toEqual([1, "Tomato"]);
    expect(prepared[2]!.args.slice(4, 6)).toEqual([2, "Potato"]);
  });
});

describe("rematchAfterInvoice", () => {
  it("数据库异常时返回 0，不把错误抛给入账流程", async () => {
    const db = {
      prepare() {
        throw new Error("db down");
      },
    } as unknown as D1Database;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(rematchAfterInvoice(db, "user-1", "project-1")).resolves.toBe(0);
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
  });
});

describe("linkDeliveryLine", () => {
  const noteRow = {
    id: "line-1",
    note_id: "note-1",
    user_id: "user-1",
    project_id: "project-1",
    line_no: 1,
    item_name: "Tomato",
    quantity: 2,
    unit: "kg",
    unit_price: 5,
    amount: 10,
    invoice_line_id: null,
    invoice_record_id: null,
    match_status: "unmatched",
    created_at: "2026-12-01",
    kind: "delivery",
    note_project_id: "project-1",
  };

  it("退货单只能关联红票", async () => {
    const { db, prepared } = scriptedDb([
      { first: { ...noteRow, kind: "return" } },
      {
        first: {
          id: "inv-line",
          record_id: "record-1",
          quantity: 2,
          invoice_status: "normal",
          project_id: "project-1",
        },
      },
    ]);
    expect(await linkDeliveryLine(db, "user-1", "line-1", "inv-line")).toBe(false);
    // 只查了两条，没有发 UPDATE
    expect(prepared).toHaveLength(2);
  });

  it("送货单不能关联红票", async () => {
    const { db } = scriptedDb([
      { first: noteRow },
      {
        first: {
          id: "inv-line",
          record_id: "record-1",
          quantity: 2,
          invoice_status: "red",
          project_id: "project-1",
        },
      },
    ]);
    expect(await linkDeliveryLine(db, "user-1", "line-1", "inv-line")).toBe(false);
  });

  it("跨项目发票行拒绝关联", async () => {
    const { db } = scriptedDb([
      { first: noteRow },
      {
        first: {
          id: "inv-line",
          record_id: "record-1",
          quantity: 2,
          invoice_status: "normal",
          project_id: "project-2",
        },
      },
    ]);
    expect(await linkDeliveryLine(db, "user-1", "line-1", "inv-line")).toBe(false);
  });

  it("数量一致写 matched，不一致写 mismatch", async () => {
    const matched = scriptedDb([
      { first: noteRow },
      {
        first: {
          id: "inv-line",
          record_id: "record-1",
          quantity: 2,
          invoice_status: "normal",
          project_id: "project-1",
        },
      },
    ]);
    expect(await linkDeliveryLine(matched.db, "user-1", "line-1", "inv-line")).toBe(true);
    expect(matched.prepared[2]!.args).toEqual([
      "inv-line",
      "record-1",
      "matched",
      "line-1",
      "user-1",
    ]);

    const mismatch = scriptedDb([
      { first: noteRow },
      {
        first: {
          id: "inv-line",
          record_id: "record-1",
          quantity: 3,
          invoice_status: "normal",
          project_id: "project-1",
        },
      },
    ]);
    expect(await linkDeliveryLine(mismatch.db, "user-1", "line-1", "inv-line")).toBe(true);
    expect(mismatch.prepared[2]!.args[2]).toBe("mismatch");
  });
});
