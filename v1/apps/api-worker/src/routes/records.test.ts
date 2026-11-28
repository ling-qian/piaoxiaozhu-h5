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

function makeDb() {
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
          if (sql.includes("FROM projects")) return { id: PROJECT_ID };
          return null;
        },
        async all() {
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

function makeApp() {
  const { db, prepared } = makeDb();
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
});
