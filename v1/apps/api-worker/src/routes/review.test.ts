/**
 * 复核队列路由。
 *
 * 只锁边界：项目归属、参数范围、批量动作与 id 过滤。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import reviewRoutes from "./review";

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const RECORD_ID = "11111111-1111-4111-8111-111111111111";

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

function makeApp(steps: Step[]) {
  const { db, prepared } = scriptedDb(steps);
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", { id: "user-1" } as never);
    await next();
  });
  app.route("/api", reviewRoutes);
  app.onError(errorHandler);
  const env = { DB: db, JWT_SECRET: "test" } as unknown as Env;
  return { app, env, prepared };
}

const project = { id: PROJECT_ID, name: "Shop", currency: "USD" };

describe("GET /projects/:projectId/review-queue", () => {
  it("非法项目 id 返回 404", async () => {
    const { app, env } = makeApp([]);
    const res = await app.request("/api/projects/not-a-uuid/review-queue", {}, env);
    expect(res.status).toBe(404);
  });

  it("limit 越界返回 400", async () => {
    const { app, env } = makeApp([]);
    const res = await app.request(
      `/api/projects/${PROJECT_ID}/review-queue?limit=0`,
      {},
      env
    );
    expect(res.status).toBe(400);
  });

  it("项目不属于当前用户返回 404", async () => {
    const { app, env } = makeApp([{ first: null }]);
    const res = await app.request(`/api/projects/${PROJECT_ID}/review-queue`, {}, env);
    expect(res.status).toBe(404);
  });

  it("返回计数与带原因的列表", async () => {
    const { app, env } = makeApp([
      { first: project },
      {
        first: {
          total: 1,
          low_confidence: 1,
          missing_amount: 0,
          missing_merchant: 0,
          missing_date: 0,
          non_invoice: 0,
          suspected_duplicate: 0,
          unmatched_red: 0,
        },
      },
      {
        all: [
          {
            id: RECORD_ID,
            project_id: PROJECT_ID,
            merchant_name: "Shop",
            amount: 10,
            invoice_date: "2026-11-01",
            direction: "out",
            confidence: 0.4,
            reason: null,
            duplicate_of: null,
            duplicate_match: null,
            duplicate_project_name: null,
            duplicate_created_at: null,
            invoice_status: "normal",
            related_record_id: null,
            is_invoice: 1,
            created_at: "2026-11-01T00:00:00Z",
          },
        ],
      },
    ]);

    const res = await app.request(
      `/api/projects/${PROJECT_ID}/review-queue?limit=10`,
      {},
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.total).toBe(1);
    expect(body.counts.low_confidence).toBe(1);
    expect(body.items[0].reasons).toEqual(["low_confidence"]);
  });
});

describe("POST /projects/:projectId/review-queue/bulk", () => {
  function post(body: unknown, steps: Step[]) {
    const { app, env, prepared } = makeApp(steps);
    return {
      prepared,
      request: app.request(
        `/api/projects/${PROJECT_ID}/review-queue/bulk`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        env
      ),
    };
  }

  it("action 不合法返回 400", async () => {
    const { request } = post({ ids: [RECORD_ID], action: "delete" }, [{ first: project }]);
    expect((await request).status).toBe(400);
  });

  it("ids 全部不是 UUID 时返回 400", async () => {
    const { request } = post({ ids: ["nope", 123], action: "confirm" }, [{ first: project }]);
    expect((await request).status).toBe(400);
  });

  it("批量确认返回实际处理条数，并只更新复核状态", async () => {
    const { request, prepared } = post(
      { ids: [RECORD_ID, RECORD_ID], action: "confirm" },
      [{ first: project }]
    );
    const res = await request;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, changed: 2 });

    const update = prepared.find((p) => p.sql.includes("UPDATE invoice_records"))!;
    expect(update.args).toContain("confirmed");
    expect(update.args).toContain(RECORD_ID);
    expect(update.sql).not.toContain("amount");
  });
});
