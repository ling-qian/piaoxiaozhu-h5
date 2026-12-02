/**
 * 批量入账的写入回归。
 *
 * 这层测试只盯一件事：INSERT 的列、占位符与绑定参数必须一一对应。
 * 价格雷达新增了 quantity / unit / unit_price 三列，占位符数错一个
 * 只会在真实 D1 上报错，跑类型检查发现不了。D1 用内存替身，记录 bind 的参数。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import recordsRoutes from "./records";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

interface Prepared {
  sql: string;
  args: unknown[];
}

interface DbOptions {
  /** findDuplicateRecord 命中时返回的首次记录 */
  duplicate?: Record<string, unknown> | null;
  /** PATCH 读到的已有记录 */
  existing?: Record<string, unknown> | null;
  /** 写入后重新查询到的记录 */
  created?: Record<string, unknown> | null;
  /** 积分余额；带 raw_text 的创建会扣分 */
  balance?: number;
  /** 详情接口里的明细行 */
  lines?: Record<string, unknown>[];
  /** 详情接口里的红票原票 */
  redDetail?: Record<string, unknown> | null;
  /** 详情接口里的待收提醒 */
  expectation?: Record<string, unknown> | null;
  /** 详情接口里已关联的红票 */
  linkedRed?: Record<string, unknown>[];
  /** 放行/撤销接口读到的记录 */
  releaseTarget?: { id: string; duplicate_of: string | null } | null;
}

function makeDb(options: DbOptions = {}) {
  const prepared: Prepared[] = [];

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
          if (sql.includes("CASE WHEN r.dedupe_key")) return options.duplicate ?? null;
          if (sql.includes("SELECT * FROM invoice_records WHERE id = ?")) {
            return options.existing ?? null;
          }
          if (sql.includes("SELECT id, duplicate_of FROM invoice_records")) {
            return options.releaseTarget ?? null;
          }
          if (sql.includes("SELECT id FROM invoice_records WHERE id = ? AND user_id = ?")) {
            return options.releaseTarget ? { id: options.releaseTarget.id } : null;
          }
          if (sql.includes("LEFT JOIN invoice_records d")) return options.created ?? null;
          if (sql.includes("JOIN invoice_records o")) return options.redDetail ?? null;
          if (sql.includes("SELECT * FROM credit_expectations")) {
            return options.expectation ?? null;
          }
          if (sql.includes("SUM(delta)")) return { bal: options.balance ?? 0 };
          if (sql.includes("FROM projects")) return { id: PROJECT_ID };
          return null;
        },
        async all() {
          if (sql.includes("FROM invoice_record_lines")) {
            return { results: options.lines ?? [] };
          }
          if (sql.includes("related_record_id = ?")) {
            return { results: options.linkedRed ?? [] };
          }
          return { results: [] };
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

function makeApp(options: DbOptions = {}) {
  const { db, prepared } = makeDb(options);
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", { id: "user-1" } as never);
    await next();
  });
  app.route("/api", recordsRoutes);
  app.onError(errorHandler);
  const env = { DB: db, JWT_SECRET: "test" } as unknown as Env;
  return { app, env, prepared };
}

describe("POST /records/batch", () => {
  it("逐行写入数量、单位与单价，占位符与绑定参数数量一致", async () => {
    const { app, env, prepared } = makeApp();

    const res = await app.request(
      "/api/records/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "out",
          merchant_name: "Sysco",
          invoice_date: "2026-11-20",
          lines: [
            { description: "Eggs", amount: 60, quantity: 30, unit: "Cases", unit_price: 1 },
            { description: "Milk", amount: 12 },
          ],
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      created: number;
      duplicates: number;
      failed: number;
      line_count: number;
    };
    expect(body).toMatchObject({ created: 2, duplicates: 0, failed: 0, line_count: 2 });

    const inserts = prepared.filter((p) => p.sql.includes("INSERT INTO invoice_records"));
    expect(inserts).toHaveLength(2);

    for (const insert of inserts) {
      // 占位符数与 bind 参数数必须一致，否则真实 D1 会直接报错
      expect((insert.sql.match(/\?/g) ?? []).length).toBe(insert.args.length);
    }

    // 列顺序：item_name(18) quantity(19) unit(20) unit_price(21) ... line_no(29)
    const eggs = inserts[0]!;
    expect(eggs.args[18]).toBe("Eggs");
    expect(eggs.args[19]).toBe(30);
    expect(eggs.args[20]).toBe("case");
    expect(eggs.args[21]).toBe(2);
    expect(eggs.args[29]).toBe(1);

    // 没填数量时三列留空，价格历史才能退回整行金额
    const milk = inserts[1]!;
    expect(milk.args[18]).toBe("Milk");
    expect(milk.args[19]).toBeNull();
    expect(milk.args[20]).toBeNull();
    expect(milk.args[21]).toBeNull();
    expect(milk.args[29]).toBe(2);
  });

  it("金额全部读不出来时返回 400，不写空记录", async () => {
    const { app, env, prepared } = makeApp();

    const res = await app.request(
      "/api/records/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "out",
          lines: [{ description: "Blurry", amount: null }],
        }),
      },
      env
    );

    expect(res.status).toBe(400);
    expect(prepared.some((p) => p.sql.includes("INSERT INTO invoice_records"))).toBe(false);
  });

  it("支出批次入账后补跑送货勾稽", async () => {
    const { app, env, prepared } = makeApp();

    const res = await app.request(
      "/api/records/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "out",
          lines: [{ description: "Eggs", amount: 60 }],
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    expect(prepared.some((p) => p.sql.includes("SELECT DISTINCT note_id"))).toBe(true);
  });

  it("收入批次不触发送货勾稽", async () => {
    const { app, env, prepared } = makeApp();

    const res = await app.request(
      "/api/records/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "income",
          lines: [{ description: "Sales", amount: 100 }],
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    expect(prepared.some((p) => p.sql.includes("SELECT DISTINCT note_id"))).toBe(false);
  });
});

const RECORD_ID = "22222222-2222-4222-8222-222222222222";

function makeRecordRow(overrides: Record<string, unknown> = {}) {
  return {
    id: RECORD_ID,
    project_id: PROJECT_ID,
    file_id: null,
    user_id: "user-1",
    direction: "out",
    merchant_name: "Sysco",
    tax_no: null,
    amount: 100.45,
    tax_amount: null,
    invoice_date: "2026-11-20",
    invoice_code: null,
    invoice_no: "INV-001",
    category_code: null,
    category_l1: null,
    category_l2: null,
    confidence: null,
    raw_text: null,
    reason: null,
    item_name: null,
    quantity: null,
    unit: null,
    unit_price: null,
    is_manual_corrected: 0,
    created_at: "2026-11-20T00:00:00Z",
    updated_at: "2026-11-20T00:00:00Z",
    invoice_fingerprint: null,
    fingerprint_strength: null,
    duplicate_of: null,
    verify_status: null,
    verify_detail: null,
    verify_checked_at: null,
    dedupe_key: null,
    invoice_status: "normal",
    related_record_id: null,
    duplicate_match: null,
    line_no: 1,
    ...overrides,
  };
}

describe("POST /records 查重", () => {
  it("写入三字段查重键，并标记首次记录来源", async () => {
    const { app, env, prepared } = makeApp({
      duplicate: {
        id: "record-old",
        project_id: "project-old",
        project_name: "老项目",
        created_at: "2026-10-01T00:00:00Z",
        invoice_date: "2026-11-20",
        amount: 100.45,
        match: "dedupe_key",
      },
      created: makeRecordRow({
        duplicate_of: "record-old",
        duplicate_match: "dedupe_key",
        dedupe_key: "v1|INV001|2026-11-20|10045",
        duplicate_project_name: "老项目",
        duplicate_created_at: "2026-10-01T00:00:00Z",
      }),
    });

    const res = await app.request(
      "/api/records",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "out",
          merchant_name: "Sysco",
          invoice_no: "INV-001",
          invoice_date: "2026-11-20",
          amount: 100.45,
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    const insert = prepared.find((p) => p.sql.includes("INSERT INTO invoice_records"))!;
    // 列顺序：… duplicate_of(22) … dedupe_key(26) invoice_status(27)
    // related_record_id(28) related_match(29) duplicate_match(30) dedupe_checked_at(31)
    expect(insert.args[22]).toBe("record-old");
    expect(insert.args[26]).toBe("v1|INV001|2026-11-20|10045");
    expect(insert.args[27]).toBe("normal");
    expect(insert.args[28]).toBeNull();
    expect(insert.args[29]).toBeNull();
    expect(insert.args[30]).toBe("dedupe_key");
    expect(insert.args[31]).toBeTruthy();
  });

  it("红冲票不标记重复，改为关联原票", async () => {
    const { app, env, prepared } = makeApp({
      balance: 10,
      duplicate: {
        id: "record-old",
        project_id: "project-old",
        project_name: "老项目",
        created_at: "2026-10-01T00:00:00Z",
        invoice_date: "2026-11-20",
        amount: 100.45,
        match: "dedupe_key",
      },
      created: makeRecordRow({ invoice_status: "red", related_record_id: "record-old" }),
    });

    const res = await app.request(
      "/api/records",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: PROJECT_ID,
          direction: "out",
          invoice_no: "INV-001",
          invoice_date: "2026-11-20",
          amount: 100.45,
          raw_text: "红字发票 对应原票",
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    const insert = prepared.find((p) => p.sql.includes("INSERT INTO invoice_records"))!;
    expect(insert.args[22]).toBeNull();
    expect(insert.args[27]).toBe("red");
    expect(insert.args[28]).toBe("record-old");
    expect(insert.args[29]).toBe("auto_key");
  });
});

describe("PATCH /records/:id 查重", () => {
  it("改金额后用合并后的新金额重算查重键", async () => {
    const { app, env, prepared } = makeApp({
      existing: makeRecordRow(),
      created: makeRecordRow({ amount: 120, dedupe_key: "v1|INV001|2026-11-20|12000" }),
    });

    const res = await app.request(
      `/api/records/${RECORD_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 120 }),
      },
      env
    );

    expect(res.status).toBe(200);
    const recompute = prepared.find((p) => p.sql.includes("SET invoice_fingerprint"))!;
    // 绑定顺序：指纹、强度、查重键、状态、关联票、匹配方式、重复票、匹配方式、检查时间、id
    expect(recompute.args[2]).toBe("v1|INV001|2026-11-20|12000");
    expect(recompute.args[3]).toBe("normal");
  });

  it("红票改金额后仍写负数，不会把 -100 改成 +80", async () => {
    const { app, env, prepared } = makeApp({
      existing: makeRecordRow({ amount: -100 }),
      created: makeRecordRow({ amount: -80, invoice_status: "red" }),
    });

    const res = await app.request(
      `/api/records/${RECORD_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 80, raw_text: "红字发票 对应原票" }),
      },
      env
    );

    expect(res.status).toBe(200);
    const update = prepared.find((p) => p.sql.startsWith("UPDATE invoice_records SET amount"))!;
    expect(update.args[0]).toBe(-80);

    const recompute = prepared.find((p) => p.sql.includes("SET invoice_fingerprint"))!;
    expect(recompute.args[3]).toBe("red");
  });

  it("人工修改自动移出复核队列", async () => {
    const { app, env, prepared } = makeApp({
      existing: makeRecordRow(),
      created: makeRecordRow({ review_status: "confirmed" }),
    });

    const res = await app.request(
      `/api/records/${RECORD_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchant_name: "New Shop" }),
      },
      env
    );

    expect(res.status).toBe(200);
    const update = prepared.find((p) =>
      p.sql.startsWith("UPDATE invoice_records SET merchant_name")
    )!;
    expect(update.sql).toContain("review_status = 'confirmed'");
    expect(update.sql).toContain("reviewed_at = ?");
    // reviewed_at / updated_at / id 三个绑定值
    expect(update.args).toHaveLength(4);
    expect(update.args.at(-1)).toBe(RECORD_ID);
  });

  it("改票号或金额后清除旧的人工放行", async () => {
    const { app, env, prepared } = makeApp({
      existing: makeRecordRow({
        dedupe_key: "v1|OLD|2026-11-20|10045",
        duplicate_of: "record-old",
        duplicate_released_at: "2026-11-21T00:00:00Z",
      }),
      created: makeRecordRow({
        amount: 120,
        dedupe_key: "v1|INV001|2026-11-20|12000",
      }),
    });

    const res = await app.request(
      `/api/records/${RECORD_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 120 }),
      },
      env
    );

    expect(res.status).toBe(200);
    expect(prepared.some((p) => p.sql.includes("duplicate_released_at = NULL"))).toBe(true);
  });
});

describe("POST /records/:id/duplicate-release", () => {
  it("非法 id 或记录不存在返回 404", async () => {
    const invalid = makeApp();
    const bad = await invalid.app.request(
      "/api/records/not-a-uuid/duplicate-release",
      { method: "POST" },
      invalid.env
    );
    expect(bad.status).toBe(404);

    const missing = makeApp({ releaseTarget: null });
    const res = await missing.app.request(
      `/api/records/${RECORD_ID}/duplicate-release`,
      { method: "POST" },
      missing.env
    );
    expect(res.status).toBe(404);
  });

  it("没有重复标记时返回 400", async () => {
    const { app, env } = makeApp({
      releaseTarget: { id: RECORD_ID, duplicate_of: null },
    });
    const res = await app.request(
      `/api/records/${RECORD_ID}/duplicate-release`,
      { method: "POST" },
      env
    );
    expect(res.status).toBe(400);
  });

  it("放行成功只写放行时间，不改金额", async () => {
    const { app, env, prepared } = makeApp({
      releaseTarget: { id: RECORD_ID, duplicate_of: "record-old" },
    });
    const res = await app.request(
      `/api/records/${RECORD_ID}/duplicate-release`,
      { method: "POST" },
      env
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; duplicate_released_at: string };
    expect(body.ok).toBe(true);
    expect(typeof body.duplicate_released_at).toBe("string");

    const update = prepared.find((p) => p.sql.includes("duplicate_released_at = ?"))!;
    expect(update.sql).not.toContain("amount");
    expect(update.sql).not.toContain("review_status");
  });
});

describe("DELETE /records/:id/duplicate-release", () => {
  it("撤销成功清空放行时间", async () => {
    const { app, env, prepared } = makeApp({
      releaseTarget: { id: RECORD_ID, duplicate_of: "record-old" },
    });
    const res = await app.request(
      `/api/records/${RECORD_ID}/duplicate-release`,
      { method: "DELETE" },
      env
    );

    expect(res.status).toBe(200);
    const update = prepared.find((p) => p.sql.includes("duplicate_released_at = NULL"))!;
    expect(update).toBeDefined();
  });
});

describe("GET /records/:id 复核字段", () => {
  it("老数据默认 pending 且视为票据", async () => {
    const { app, env } = makeApp({ created: makeRecordRow() });

    const res = await app.request(`/api/records/${RECORD_ID}`, {}, env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      review_status: string;
      reviewed_at: string | null;
      is_invoice: number;
    };
    expect(body.review_status).toBe("pending");
    expect(body.reviewed_at).toBeNull();
    expect(body.is_invoice).toBe(1);
  });

  it("人工放行后不再标为重复，但保留首次记录信息", async () => {
    const { app, env } = makeApp({
      created: makeRecordRow({
        duplicate_of: "record-old",
        duplicate_released_at: "2026-12-01T00:00:00Z",
        duplicate_project_name: "老项目",
      }),
    });

    const res = await app.request(`/api/records/${RECORD_ID}`, {}, env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      is_duplicate: boolean;
      duplicate_of: string | null;
      duplicate_released_at: string | null;
    };
    expect(body.is_duplicate).toBe(false);
    expect(body.duplicate_of).toBe("record-old");
    expect(body.duplicate_released_at).toBe("2026-12-01T00:00:00Z");
  });
});

describe("GET /records/:id 明细与红票", () => {
  it("红票返回行项目、合计校验与原票详情", async () => {
    const { app, env } = makeApp({
      created: makeRecordRow({
        amount: -72,
        related_record_id: "blue-1",
        related_match: "auto_amount",
      }),
      lines: [
        { id: "l1", line_no: 1, item_name: "鸡蛋", amount: 60 },
        { id: "l2", line_no: 2, item_name: "牛奶", amount: 12 },
      ],
      redDetail: {
        related_record_id: "blue-1",
        related_match: "auto_amount",
        related_project_id: PROJECT_ID,
        related_merchant_name: "Sysco",
        related_invoice_date: "2026-11-20",
        related_amount: 72,
      },
    });

    const res = await app.request(`/api/records/${RECORD_ID}`, {}, env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      related_match: string | null;
      lines: unknown[];
      line_check: unknown;
      red: unknown;
      credit: unknown;
    };
    expect(body.related_match).toBe("auto_amount");
    expect(body.lines).toHaveLength(2);
    expect(body.line_check).toEqual({ sum: 72, total: -72, ok: false, diff: 144 });
    expect(body.red).toMatchObject({ related_record_id: "blue-1", related_match: "auto_amount" });
    expect(body.credit).toBeNull();
  });

  it("蓝票返回待收提醒与已收到的红票", async () => {
    const { app, env } = makeApp({
      created: makeRecordRow({ amount: 100 }),
      expectation: {
        id: "exp-1",
        expected_amount: 100,
        expected_date: "2026-12-31",
        status: "open",
        note: "等供应商红冲",
      },
      linkedRed: [
        { id: "red-1", amount: -40, invoice_date: "2026-12-01", created_at: "x" },
      ],
    });

    const res = await app.request(`/api/records/${RECORD_ID}`, {}, env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      lines: unknown[];
      red: unknown;
      credit: {
        expectation_id: string;
        status: string;
        received_amount: number;
        linked: unknown[];
      };
    };
    expect(body.lines).toEqual([]);
    expect(body.red).toBeNull();
    expect(body.credit).toMatchObject({
      expectation_id: "exp-1",
      status: "open",
      received_amount: 40,
    });
    expect(body.credit.linked).toHaveLength(1);
  });
});
