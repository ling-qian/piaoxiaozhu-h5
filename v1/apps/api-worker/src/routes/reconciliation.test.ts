/**
 * 送货/退货/补送勾稽路由。
 *
 * 只锁边界：项目归属、单据类型与日期、关联校验、删除与重新匹配。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import reconciliationRoutes from "./reconciliation";

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const NOTE_ID = "44444444-4444-4444-8444-444444444444";
const LINE_ID = "55555555-5555-4555-8555-555555555555";
const INVOICE_LINE_ID = "66666666-6666-4666-8666-666666666666";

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

function makeApp(steps: Step[]) {
  const { db, prepared } = scriptedDb(steps);
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", { id: "user-1" } as never);
    await next();
  });
  app.route("/api", reconciliationRoutes);
  app.onError(errorHandler);
  const env = { DB: db, JWT_SECRET: "test" } as unknown as Env;
  return { app, env, prepared };
}

const project = { id: PROJECT_ID, name: "Shop", currency: "USD" };

function post(path: string, body: unknown, steps: Step[]) {
  const { app, env, prepared } = makeApp(steps);
  return {
    prepared,
    request: app.request(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      env
    ),
  };
}

describe("POST /projects/:projectId/delivery-notes", () => {
  const path = `/api/projects/${PROJECT_ID}/delivery-notes`;

  it("单据类型不合法返回 400", async () => {
    const { request } = post(path, { kind: "purchase", lines: [] }, [{ first: project }]);
    expect((await request).status).toBe(400);
  });

  it("没有有效商品行返回 400", async () => {
    const { request } = post(
      path,
      { kind: "delivery", lines: [{ item_name: "Tomato" }] },
      [{ first: project }]
    );
    expect((await request).status).toBe(400);
  });

  it("日期格式不合法返回 400", async () => {
    const { request } = post(
      path,
      {
        kind: "delivery",
        note_date: "2026/12/01",
        lines: [{ item_name: "Tomato", quantity: 1 }],
      },
      [{ first: project }]
    );
    expect((await request).status).toBe(400);
  });

  it("登记成功返回行数并自动匹配", async () => {
    const { request } = post(
      path,
      {
        kind: "delivery",
        merchant_name: "Fresh Farm",
        note_date: "2026-12-01",
        lines: [{ item_name: "Tomato", quantity: 2, amount: 10 }],
      },
      [
        { first: project },
        {
          first: {
            id: NOTE_ID,
            user_id: "user-1",
            project_id: PROJECT_ID,
            kind: "delivery",
            note_date: "2026-12-01",
            status: "open",
          },
        },
        { all: [] },
      ]
    );

    const res = await request;
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.line_count).toBe(1);
    expect(body.matched).toBe(0);
    expect(typeof body.id).toBe("string");
  });
});

describe("POST /projects/:projectId/reconciliation/rematch", () => {
  it("重新匹配返回本次匹配行数", async () => {
    const { request } = post(
      `/api/projects/${PROJECT_ID}/reconciliation/rematch`,
      {},
      [{ first: project }, { all: [] }]
    );
    const res = await request;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, matched: 0 });
  });
});

describe("GET /projects/:projectId/reconciliation", () => {
  it("返回单据与五类差异", async () => {
    const { app, env } = makeApp([
      { first: project },
      { all: [] },
      { all: [] },
    ]);
    const res = await app.request(
      `/api/projects/${PROJECT_ID}/reconciliation`,
      {},
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.summary.notes).toBe(0);
    expect(body.notes).toEqual([]);
    expect(body.delivered_not_invoiced).toEqual([]);
  });
});

describe("DELETE /delivery-notes/:id", () => {
  it("非法 id 返回 404，不存在返回 404", async () => {
    const invalid = makeApp([]);
    const bad = await invalid.app.request("/api/delivery-notes/nope", { method: "DELETE" }, invalid.env);
    expect(bad.status).toBe(404);

    const missing = makeApp([{ first: null }]);
    const res = await missing.app.request(
      `/api/delivery-notes/${NOTE_ID}`,
      { method: "DELETE" },
      missing.env
    );
    expect(res.status).toBe(404);
  });

  it("删除成功返回 204", async () => {
    const { app, env } = makeApp([{ first: { id: NOTE_ID } }]);
    const res = await app.request(`/api/delivery-notes/${NOTE_ID}`, { method: "DELETE" }, env);
    expect(res.status).toBe(204);
  });
});

describe("POST /delivery-lines/:id/link", () => {
  it("invoice_line_id 不合法返回 400", async () => {
    const { request } = post(
      `/api/delivery-lines/${LINE_ID}/link`,
      { invoice_line_id: "nope" },
      []
    );
    expect((await request).status).toBe(400);
  });

  it("关联条件不满足返回 400", async () => {
    const { request } = post(
      `/api/delivery-lines/${LINE_ID}/link`,
      { invoice_line_id: INVOICE_LINE_ID },
      [
        {
          first: {
            id: LINE_ID,
            note_id: NOTE_ID,
            user_id: "user-1",
            project_id: PROJECT_ID,
            line_no: 1,
            item_name: "Tomato",
            quantity: 2,
            unit: null,
            unit_price: 5,
            amount: 10,
            invoice_line_id: null,
            invoice_record_id: null,
            match_status: "unmatched",
            created_at: "2026-12-01",
            kind: "delivery",
            note_project_id: PROJECT_ID,
          },
        },
        {
          first: {
            id: INVOICE_LINE_ID,
            record_id: "record-1",
            quantity: 2,
            invoice_status: "red",
            project_id: PROJECT_ID,
          },
        },
      ]
    );
    expect((await request).status).toBe(400);
  });

  it("关联成功返回 ok", async () => {
    const { request } = post(
      `/api/delivery-lines/${LINE_ID}/link`,
      { invoice_line_id: INVOICE_LINE_ID },
      [
        {
          first: {
            id: LINE_ID,
            note_id: NOTE_ID,
            user_id: "user-1",
            project_id: PROJECT_ID,
            line_no: 1,
            item_name: "Tomato",
            quantity: 2,
            unit: null,
            unit_price: 5,
            amount: 10,
            invoice_line_id: null,
            invoice_record_id: null,
            match_status: "unmatched",
            created_at: "2026-12-01",
            kind: "delivery",
            note_project_id: PROJECT_ID,
          },
        },
        {
          first: {
            id: INVOICE_LINE_ID,
            record_id: "record-1",
            quantity: 2,
            invoice_status: "normal",
            project_id: PROJECT_ID,
          },
        },
      ]
    );
    const res = await request;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("GET /delivery-lines/:id/candidates", () => {
  it("单据行不存在返回 404", async () => {
    const { app, env } = makeApp([{ first: null }]);
    const res = await app.request(
      `/api/delivery-lines/${LINE_ID}/candidates`,
      {},
      env
    );
    expect(res.status).toBe(404);
  });

  it("按单据类型返回候选发票行", async () => {
    const { app, env, prepared } = makeApp([
      { first: { project_id: PROJECT_ID, kind: "return" } },
      {
        all: [
          {
            id: INVOICE_LINE_ID,
            record_id: "record-1",
            merchant_name: "Fresh Farm",
            invoice_date: "2026-11-01",
            item_name: "Tomato",
            quantity: 2,
            unit: "kg",
            amount: -10,
          },
        ],
      },
    ]);
    const res = await app.request(
      `/api/delivery-lines/${LINE_ID}/candidates?q=tomato`,
      {},
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.items).toHaveLength(1);
    // 退货单只查红票
    expect(prepared[1]!.args).toContain("red");
  });
});
