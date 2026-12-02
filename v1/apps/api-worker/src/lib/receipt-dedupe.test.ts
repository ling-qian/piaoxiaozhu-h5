/**
 * 查重键与红冲识别。
 *
 * 这层的每个判断都直接影响「同一张票会不会被误报」：
 * 号码规范化、日期截断、金额精度、负数/红冲的排除都要固定下来。
 */

import { describe, expect, it } from "vitest";

import {
  buildDedupeKey,
  detectInvoiceStatus,
  findDuplicateRecord,
  normalizeInvoiceNo,
} from "./receipt-dedupe";

describe("normalizeInvoiceNo", () => {
  it("去掉分隔符并统一大写", () => {
    expect(normalizeInvoiceNo("inv-2026 001")).toBe("INV2026001");
    expect(normalizeInvoiceNo("  25112000000012345678 ")).toBe("25112000000012345678");
  });

  it("空值返回空串", () => {
    expect(normalizeInvoiceNo(null)).toBe("");
    expect(normalizeInvoiceNo("")).toBe("");
  });
});

describe("buildDedupeKey", () => {
  it("号码 + 日期 + 分 组成可读键", () => {
    expect(
      buildDedupeKey({
        invoiceNo: "INV-001",
        invoiceDate: "2026-11-20T09:30:00Z",
        amountCents: 10045,
      })
    ).toBe("v1|INV001|2026-11-20|10045");
  });

  it("金额四舍五入到分", () => {
    expect(
      buildDedupeKey({ invoiceNo: "A1", invoiceDate: "2026-11-20", amountCents: 100.6 })
    ).toBe("v1|A1|2026-11-20|101");
  });

  it("缺号码、日期格式不对、非正金额都不生成键", () => {
    expect(buildDedupeKey({ invoiceNo: null, invoiceDate: "2026-11-20", amountCents: 100 })).toBeNull();
    expect(buildDedupeKey({ invoiceNo: "A1", invoiceDate: "2026/11/20", amountCents: 100 })).toBeNull();
    expect(buildDedupeKey({ invoiceNo: "A1", invoiceDate: "2026-11-20", amountCents: 0 })).toBeNull();
    expect(buildDedupeKey({ invoiceNo: "A1", invoiceDate: "2026-11-20", amountCents: -100 })).toBeNull();
    expect(buildDedupeKey({ invoiceNo: "A1", invoiceDate: "2026-11-20", amountCents: null })).toBeNull();
  });
});

describe("detectInvoiceStatus", () => {
  it("按票面关键词识别红冲", () => {
    expect(detectInvoiceStatus("红字发票")).toBe("red");
    expect(detectInvoiceStatus("本票为红冲")).toBe("red");
    expect(detectInvoiceStatus("Credit Note CN-001")).toBe("red");
    expect(detectInvoiceStatus("credit memo")).toBe("red");
  });

  it("负金额本身不算红冲", () => {
    expect(detectInvoiceStatus("退款 -100.00")).toBe("normal");
    expect(detectInvoiceStatus(null)).toBe("normal");
  });
});

function fakeDb(rows: {
  duplicate?: Record<string, unknown> | null;
}) {
  const prepared: Array<{ sql: string; args: unknown[] }> = [];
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
          if (sql.includes("CASE WHEN r.dedupe_key")) return rows.duplicate ?? null;
          return null;
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

describe("findDuplicateRecord", () => {
  it("没有键和指纹时不查库", async () => {
    const { db, prepared } = fakeDb({});
    const hit = await findDuplicateRecord(db, "user-1", { dedupeKey: null, fingerprint: null });
    expect(hit).toBeNull();
    expect(prepared).toHaveLength(0);
  });

  it("优先 dedupe_key，只有历史行才回退旧指纹", async () => {
    const { db, prepared } = fakeDb({
      duplicate: {
        id: "record-1",
        project_id: "project-1",
        project_name: "总店",
        created_at: "2026-10-01T00:00:00Z",
        invoice_date: "2026-11-20",
        amount: 100.45,
        match: "dedupe_key",
      },
    });

    const hit = await findDuplicateRecord(db, "user-1", {
      dedupeKey: "v1|A1|2026-11-20|10045",
      fingerprint: "v1:abc",
      excludeId: "record-new",
    });

    expect(hit?.id).toBe("record-1");
    expect(hit?.match).toBe("dedupe_key");

    const query = prepared[0]!;
    // 新行按 dedupe_key 命中；旧行（dedupe_key 为空）才允许用指纹匹配
    expect(query.sql).toContain("r.dedupe_key = ?");
    expect(query.sql).toContain("r.dedupe_key IS NULL AND r.invoice_fingerprint = ?");
    expect(query.sql).toContain("r.id <> ?");
    expect(query.sql).toContain("COALESCE(r.invoice_status, 'normal') <> 'red'");
    expect(query.args).toEqual([
      "v1|A1|2026-11-20|10045",
      "user-1",
      "record-new",
      "v1|A1|2026-11-20|10045",
      "v1:abc",
    ]);
  });

  it("只有旧指纹时只比指纹", async () => {
    const { db, prepared } = fakeDb({
      duplicate: { id: "old", match: "legacy_fingerprint", project_name: "老项目" },
    });

    const hit = await findDuplicateRecord(db, "user-1", {
      dedupeKey: null,
      fingerprint: "v1:abc",
      excludeId: "new",
    });

    expect(hit?.match).toBe("legacy_fingerprint");
    expect(prepared[0]!.sql).not.toContain("r.dedupe_key IS NULL");
    expect(prepared[0]!.args).toEqual(["v1:abc", "user-1", "new", "v1:abc"]);
  });
});
