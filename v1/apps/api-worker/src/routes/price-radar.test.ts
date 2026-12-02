/**
 * 价格雷达路由。
 *
 * 聚合逻辑在 `lib/price-radar.test.ts` 里测过，这里只关心路由自己：
 * 项目归属、参数边界、取数条件，以及响应有没有把币种和口径带上。
 * D1 用内存替身；日期跟着「今天」走，避免用例过几天失效。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import { isoDate, type RadarRow } from "../lib/price-radar";
import priceRadarRoutes from "./price-radar";

// ──────────────────────────────────────────── 内存 D1 替身

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function makeDb(opts: { owned?: boolean; rows?: RadarRow[]; sqls?: string[] } = {}) {
  const { owned = true, rows = [], sqls = [] } = opts;

  const db = {
    prepare(sql: string) {
      sqls.push(sql);
      return {
        bind(..._args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM projects")) {
                return owned ? { id: PROJECT_ID, name: "Main", currency: "CNY" } : null;
              }
              return null;
            },
            async all() {
              if (sql.includes("FROM invoice_records")) return { results: rows };
              return { results: [] };
            },
            async run() {
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
  return db as unknown as D1Database;
}

// ──────────────────────────────────────────── 测试用的应用与 env

function makeApp(opts: Parameters<typeof makeDb>[0] = {}) {
  const sqls: string[] = [];
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", { id: "user-1" } as never);
    await next();
  });
  app.route("/", priceRadarRoutes);
  app.onError(errorHandler);
  const env = { DB: makeDb({ ...opts, sqls }), JWT_SECRET: "test" } as unknown as Env;
  return { app, env, sqls };
}

function get(path: string, opts: Parameters<typeof makeDb>[0] = {}) {
  const { app, env } = makeApp(opts);
  return app.request(path, {}, env);
}

/** 相对今天算日期，保证「最近一次」永远落在默认 30 天窗口里 */
function daysBack(n: number): string {
  return isoDate(new Date(Date.now() - n * 86_400_000));
}

function fixture(): RadarRow[] {
  return [
    {
      merchant_name: "Fresh Farm",
      item_name: "鸡蛋 30枚",
      amount: 60,
      quantity: 30,
      unit: "枚",
      invoice_date: daysBack(15),
    },
    {
      merchant_name: "Fresh Farm",
      item_name: "鸡蛋 30枚",
      amount: 66,
      quantity: 30,
      unit: "枚",
      invoice_date: daysBack(5),
    },
    {
      merchant_name: "Other Shop",
      item_name: "牛奶 1L",
      amount: 10,
      invoice_date: daysBack(20),
    },
    {
      merchant_name: "Other Shop",
      item_name: "牛奶 1L",
      amount: 12,
      invoice_date: daysBack(6),
    },
  ];
}

describe("价格雷达路由", () => {
  it("别人的项目返回 404", async () => {
    const res = await get(`/projects/${PROJECT_ID}/price-radar`, { owned: false });
    expect(res.status).toBe(404);
  });

  it("days 越界返回 400", async () => {
    for (const bad of ["6", "181", "abc", "1.5", ""]) {
      const res = await get(`/projects/${PROJECT_ID}/price-radar?days=${bad}`);
      expect(res.status).toBe(400);
    }
  });

  it("limit 越界返回 400", async () => {
    for (const bad of ["0", "51", "abc", "1.5"]) {
      const res = await get(`/projects/${PROJECT_ID}/price-radar?limit=${bad}`);
      expect(res.status).toBe(400);
    }
  });

  it("没有数据时也把币种与口径带回来", async () => {
    const res = await get(`/projects/${PROJECT_ID}/price-radar`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      currency: string;
      basis: string;
      days: number;
      items: unknown[];
      scanned: number;
    };
    expect(body.currency).toBe("CNY");
    expect(body.basis).toBe("line_amount");
    expect(body.days).toBe(30);
    expect(body.items).toEqual([]);
    expect(body.scanned).toBe(0);
  });

  it("返回最近一次与上一次的价格与涨幅", async () => {
    const res = await get(`/projects/${PROJECT_ID}/price-radar`, { rows: fixture() });

    const body = (await res.json()) as {
      basis: string;
      items: Array<{
        item_name: string;
        basis: string;
        unit: string | null;
        latest: { price: number };
        previous: { price: number };
        change_amount: number;
        change_pct: number;
      }>;
    };

    expect(body.basis).toBe("mixed");

    const eggs = body.items.find((i) => i.item_name === "鸡蛋 30枚");
    expect(eggs).toBeDefined();
    expect(eggs!.basis).toBe("unit_price");
    expect(eggs!.unit).toBe("枚");
    expect(eggs!.latest.price).toBe(2.2);
    expect(eggs!.previous.price).toBe(2);
    expect(eggs!.change_amount).toBe(0.2);
    expect(eggs!.change_pct).toBe(10);

    const milk = body.items.find((i) => i.item_name === "牛奶 1L");
    expect(milk).toBeDefined();
    expect(milk!.basis).toBe("line_amount");
    expect(milk!.change_pct).toBe(20);
  });

  it("只取出账记录，并带上数量与单价列", async () => {
    const { app, env, sqls } = makeApp();
    const res = await app.request(`/projects/${PROJECT_ID}/price-radar`, {}, env);

    expect(res.status).toBe(200);
    const query = sqls.find((s) => s.includes("FROM invoice_records")) ?? "";
    expect(query).toContain("direction = 'out'");
    expect(query).toContain("item_name IS NOT NULL");
    expect(query).toContain("quantity");
    expect(query).toContain("unit_price");
  });

  it("合并发票明细与对账单行，排除红票与非商品行", async () => {
    const { app, env, sqls } = makeApp();
    const res = await app.request(`/projects/${PROJECT_ID}/price-radar`, {}, env);

    expect(res.status).toBe(200);
    const query = sqls.find((s) => s.includes("invoice_record_lines")) ?? "";
    expect(query).toContain("UNION ALL");
    expect(query).toContain("line_type = 'item'");
    expect(query).toContain("COALESCE(r.invoice_status, 'normal') <> 'red'");
    expect(query).toContain("COALESCE(invoice_status, 'normal') <> 'red'");
  });

  it("merchant 参数按归一化后的供应商名过滤", async () => {
    const res = await get(
      `/projects/${PROJECT_ID}/price-radar?merchant=${encodeURIComponent("  FRESH   farm ")}`,
      { rows: fixture() }
    );

    const body = (await res.json()) as { items: Array<{ item_name: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.item_name).toBe("鸡蛋 30枚");
  });
});
