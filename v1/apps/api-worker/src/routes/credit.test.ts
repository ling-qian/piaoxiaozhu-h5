/**
 * 红票/贷项路由。
 *
 * 自动关联在创建记录时完成，这里只锁人工动作的边界：
 * 越权/类型校验、候选搜索口径、待收提醒的新增/修改/取消，
 * 以及项目页汇总的月份参数。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import creditRoutes from "./credit";

const RECORD_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const EXPECTATION_ID = "44444444-4444-4444-8444-444444444444";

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
  app.route("/api", creditRoutes);
  app.onError(errorHandler);
  const env = { DB: db, JWT_SECRET: "test" } as unknown as Env;
  return { app, env, prepared };
}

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

describe("POST /records/:id/red-link", () => {
  it("非 UUID 返回 404，related_record_id 不合法返回 400", async () => {
    const invalidPath = makeApp([]);
    const bad = await invalidPath.app.request(
      "/api/records/not-a-uuid/red-link",
      { method: "POST", body: "{}" },
      invalidPath.env
    );
    expect(bad.status).toBe(404);

    const { app, env } = makeApp([{ first: { id: RECORD_ID, invoice_status: "red" } }]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/red-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ related_record_id: "nope" }),
      },
      env
    );
    expect(res.status).toBe(400);
  });

  it("关联失败（非红票/别人的票/原票也是红票）返回 400", async () => {
    const { app, env } = makeApp([{ first: { id: RECORD_ID, invoice_status: "normal" } }]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/red-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ related_record_id: OTHER_ID }),
      },
      env
    );

    expect(res.status).toBe(400);
  });

  it("关联成功返回 manual，并刷新原票提醒", async () => {
    const { app, env, prepared } = makeApp([
      { first: { id: RECORD_ID, invoice_status: "red" } },
      { first: { id: OTHER_ID, invoice_status: "normal" } },
      { first: null },
    ]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/red-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ related_record_id: OTHER_ID }),
      },
      env
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { related_record_id: string; related_match: string };
    expect(body).toEqual({ ok: true, related_record_id: OTHER_ID, related_match: "manual" });
    expect(
      prepared.some((p) => p.sql.includes("related_match = 'manual'"))
    ).toBe(true);
  });
});

describe("DELETE /records/:id/red-link", () => {
  it("红票不存在返回 404", async () => {
    const { app, env } = makeApp([{ first: null }]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/red-link`,
      { method: "DELETE" },
      env
    );
    expect(res.status).toBe(404);
  });

  it("解除成功返回 204，并清空原票关联", async () => {
    const { app, env, prepared } = makeApp([
      { first: { id: RECORD_ID, related_record_id: null } },
    ]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/red-link`,
      { method: "DELETE" },
      env
    );

    expect(res.status).toBe(204);
    expect(prepared.some((p) => p.sql.includes("related_record_id = NULL"))).toBe(true);
  });
});

describe("GET /records/:id/credit-candidates", () => {
  it("记录不存在返回 404，非红票返回 400", async () => {
    const missing = makeApp([{ first: null }]);
    const notFoundRes = await missing.app.request(
      `/api/records/${RECORD_ID}/credit-candidates`,
      {},
      missing.env
    );
    expect(notFoundRes.status).toBe(404);

    const { app, env } = makeApp([
      { first: { id: RECORD_ID, invoice_status: "normal" } },
    ]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/credit-candidates`,
      {},
      env
    );
    expect(res.status).toBe(400);
  });

  it("只找同用户的普通支出，按金额接近度排序", async () => {
    const items = [
      {
        id: OTHER_ID,
        merchant_name: "Fresh Farm",
        amount: 100,
        invoice_date: "2026-11-01",
        invoice_no: null,
        project_id: PROJECT_ID,
        project_name: "Main",
      },
    ];
    const { app, env, prepared } = makeApp([
      {
        first: {
          id: RECORD_ID,
          invoice_status: "red",
          amount: -100,
          merchant_name: "Fresh Farm",
          invoice_date: "2026-11-20",
          project_id: PROJECT_ID,
          direction: "out",
        },
      },
      { all: items },
    ]);
    const res = await app.request(
      `/api/records/${RECORD_ID}/credit-candidates?q=FRESH`,
      {},
      env
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items });

    const query = prepared.find((p) => p.sql.includes("FROM invoice_records r"))!;
    expect(query.sql).toContain("COALESCE(r.invoice_status, 'normal') = 'normal'");
    expect(query.sql).toContain("r.direction = 'out'");
    expect(query.args[0]).toBe("user-1");
    expect(query.args[1]).toBe(RECORD_ID);
    expect(query.args).toContain("%FRESH%");
    // 最后的排序参数是红票的绝对金额
    expect(query.args.at(-1)).toBe(100);
  });
});

describe("POST /records/:id/credit-expectation", () => {
  it("红票与收入不能标记待收", async () => {
    const red = makeApp([
      { first: { id: RECORD_ID, invoice_status: "red", direction: "out", project_id: PROJECT_ID } },
    ]);
    expect(
      (
        await red.app.request(
          `/api/records/${RECORD_ID}/credit-expectation`,
          { method: "POST", body: "{}" },
          red.env
        )
      ).status
    ).toBe(400);

    const income = makeApp([
      { first: { id: RECORD_ID, invoice_status: "normal", direction: "income", project_id: PROJECT_ID } },
    ]);
    expect(
      (
        await income.app.request(
          `/api/records/${RECORD_ID}/credit-expectation`,
          { method: "POST", body: "{}" },
          income.env
        )
      ).status
    ).toBe(400);
  });

  it("预期金额为负或日期格式不对返回 400", async () => {
    const record = { first: { id: RECORD_ID, invoice_status: "normal", direction: "out", project_id: PROJECT_ID } };

    const negative = makeApp([record]);
    expect(
      (
        await negative.app.request(
          `/api/records/${RECORD_ID}/credit-expectation`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expected_amount: -1 }),
          },
          negative.env
        )
      ).status
    ).toBe(400);

    const badDate = makeApp([record]);
    expect(
      (
        await badDate.app.request(
          `/api/records/${RECORD_ID}/credit-expectation`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expected_date: "2026/12/01" }),
          },
          badDate.env
        )
      ).status
    ).toBe(400);
  });

  it("已有 open 提醒时更新，没有时新建并返回 201", async () => {
    const updated = await post(
      `/api/records/${RECORD_ID}/credit-expectation`,
      { expected_amount: 50, expected_date: "2026-12-20", note: "等红冲" },
      [
        { first: { id: RECORD_ID, invoice_status: "normal", direction: "out", project_id: PROJECT_ID } },
        { first: { id: EXPECTATION_ID, status: "open", expected_amount: 100 } },
      ]
    );
    expect((await updated.request).status).toBe(200);
    expect(
      updated.prepared.some((p) => p.sql.includes("UPDATE credit_expectations"))
    ).toBe(true);

    const created = await post(
      `/api/records/${RECORD_ID}/credit-expectation`,
      { expected_amount: 50 },
      [
        { first: { id: RECORD_ID, invoice_status: "normal", direction: "out", project_id: PROJECT_ID } },
        { first: null },
      ]
    );
    expect((await created.request).status).toBe(201);
    const insert = created.prepared.find((p) =>
      p.sql.includes("INSERT INTO credit_expectations")
    );
    expect(insert).toBeDefined();
    expect(insert!.args.slice(1, 5)).toEqual([
      "user-1",
      PROJECT_ID,
      RECORD_ID,
      50,
    ]);
  });
});

describe("PATCH /DELETE credit-expectations/:id", () => {
  it("提醒不存在返回 404", async () => {
    const patch = makeApp([{ first: null }]);
    expect(
      (
        await patch.app.request(
          `/api/credit-expectations/${EXPECTATION_ID}`,
          { method: "PATCH", body: "{}" },
          patch.env
        )
      ).status
    ).toBe(404);

    const del = makeApp([{ first: null }]);
    expect(
      (
        await del.app.request(
          `/api/credit-expectations/${EXPECTATION_ID}`,
          { method: "DELETE" },
          del.env
        )
      ).status
    ).toBe(404);
  });

  it("修改时校验金额与日期，成功后返回 ok", async () => {
    const bad = makeApp([
      { first: { id: EXPECTATION_ID, expected_amount: 100, expected_date: null } },
    ]);
    expect(
      (
        await bad.app.request(
          `/api/credit-expectations/${EXPECTATION_ID}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expected_amount: -5 }),
          },
          bad.env
        )
      ).status
    ).toBe(400);

    const ok = makeApp([
      { first: { id: EXPECTATION_ID, expected_amount: 100, expected_date: null } },
    ]);
    const res = await ok.app.request(
      `/api/credit-expectations/${EXPECTATION_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expected_amount: 80 }),
      },
      ok.env
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("取消提醒是软删除（status=cancelled），返回 204", async () => {
    const { app, env, prepared } = makeApp([
      { first: { id: EXPECTATION_ID } },
    ]);
    const res = await app.request(
      `/api/credit-expectations/${EXPECTATION_ID}`,
      { method: "DELETE" },
      env
    );

    expect(res.status).toBe(204);
    const update = prepared.find((p) => p.sql.includes("status = 'cancelled'"));
    expect(update).toBeDefined();
  });
});

describe("GET /projects/:projectId/credit-summary", () => {
  it("别人的项目返回 404，month 格式不对返回 400", async () => {
    const missing = makeApp([{ first: null }]);
    const notFoundRes = await missing.app.request(
      `/api/projects/${PROJECT_ID}/credit-summary`,
      {},
      missing.env
    );
    expect(notFoundRes.status).toBe(404);

    const badMonth = makeApp([{ first: { id: PROJECT_ID } }]);
    expect(
      (
        await badMonth.app.request(
          `/api/projects/${PROJECT_ID}/credit-summary?month=2026-1`,
          {},
          badMonth.env
        )
      ).status
    ).toBe(400);
  });

  it("返回未关联红票、待收、逾期与本月已收", async () => {
    const { app, env } = makeApp([
      { first: { id: PROJECT_ID } },
      { all: [] },
      { first: { n: 0 } },
      { all: [] },
      { first: { n: 0, overdue: 0 } },
      { first: { n: 0 } },
    ]);
    const res = await app.request(
      `/api/projects/${PROJECT_ID}/credit-summary?month=2026-12`,
      {},
      env
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      unmatched_red: [],
      unmatched_count: 0,
      open_expectations: [],
      open_count: 0,
      overdue_count: 0,
      received_month_count: 0,
    });
  });
});
