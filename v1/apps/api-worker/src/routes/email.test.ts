/**
 * 邮件接口里「涨价周报测试」这一条。
 *
 * 周报正文与发送逻辑在 `lib/price-digest.test.ts` 里测过；这里只锁接口契约：
 * 前端按 400 判断「没有可比涨价」，按 200 判断已发出，别再改掉。
 */

import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import emailRoutes from "./email";

const PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Main St Kitchen",
  currency: "USD",
};

const USER = { id: "user-1", email: "owner@example.com", email_opt_out: 0 };

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
}

function makeDb(rows: unknown[] = []): D1Database {
  const db = {
    prepare(sql: string) {
      const stmt = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          stmt.args = args;
          return stmt;
        },
        async all() {
          if (sql.includes("FROM users")) return { results: [USER] };
          if (sql.includes("FROM projects")) return { results: [PROJECT] };
          if (sql.includes("FROM invoice_records")) return { results: rows };
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    JWT_SECRET: "test-secret",
    RESEND_API_KEY: "resend-key",
    EMAIL_FROM: "SortReceipts <no-reply@example.com>",
    APP_BASE_URL: "https://app.example.com",
  } as unknown as Env;
}

function request(user: unknown, rows: unknown[] = []) {
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", user as never);
    await next();
  });
  app.route("/", emailRoutes);
  app.onError(errorHandler);

  return app.request(
    "/email/price-digest/test",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    makeEnv(makeDb(rows))
  );
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /email/price-digest/test", () => {
  it("没绑邮箱返回 400", async () => {
    const res = await request({ ...USER, email: null });
    expect(res.status).toBe(400);
  });

  it("已退订返回 400", async () => {
    const res = await request({ ...USER, email_opt_out: 1 });
    expect(res.status).toBe(400);
  });

  it("没有可比涨价时返回 no_price_changes，不发邮件", async () => {
    const res = await request(USER, []);

    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("no_price_changes");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("有按单价的涨价时立刻发一封", async () => {
    const res = await request(USER, [
      { merchant_name: "Sysco", item_name: "鸡蛋", amount: 60, quantity: 30, unit: "枚", invoice_date: daysAgo(20) },
      { merchant_name: "Sysco", item_name: "鸡蛋", amount: 66, quantity: 30, unit: "枚", invoice_date: daysAgo(3) },
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { sent_to: string };
    expect(body.sent_to).toBe("owner@example.com");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(call[1].body));
    expect(payload.subject).toBe("1 supplier price increase this week");
  });
});
