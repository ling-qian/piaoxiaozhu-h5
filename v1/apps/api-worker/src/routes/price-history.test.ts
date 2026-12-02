/**
 * 供应商价格历史路由。
 *
 * ## 为什么测这一层
 *
 * 聚合逻辑已经在 `lib/price-history.test.ts` 里测过了，这里只关心路由自己的
 * 三件事：项目归属拦不拦得住、`months` 参数边界、响应有没有把口径说清楚。
 * D1 用内存替身，不碰网络，也不依赖跑测试当天是哪个月。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import { monthKeys, type PriceRow } from "../lib/price-history";
import priceHistoryRoutes from "./price-history";

// ──────────────────────────────────────────── 内存 D1 替身

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function makeDb(opts: { owned?: boolean; rows?: PriceRow[]; sqls?: string[] } = {}) {
  const { owned = true, rows = [], sqls = [] } = opts;

  const db = {
    prepare(sql: string) {
      sqls.push(sql);
      return {
        bind(..._args: unknown[]) {
          return {
            async first() {
              // 项目归属：owned=false 时模拟别人的项目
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
  app.route("/", priceHistoryRoutes);
  app.onError(errorHandler);
  const env = { DB: makeDb({ ...opts, sqls }), JWT_SECRET: "test" } as unknown as Env;
  return { app, env, sqls };
}

function get(path: string, opts: Parameters<typeof makeDb>[0] = {}) {
  const { app, env } = makeApp(opts);
  return app.request(path, {}, env);
}

/**
 * 测试数据跟着「当前月份」走，避免写死 2026-09 这类日期后
 * 过几个月测试自己失效。
 */
function fixture(): { m0: string; m1: string; rows: PriceRow[] } {
  const [m0 = "", m1 = ""] = monthKeys(3);

  return {
    m0,
    m1,
    rows: [
      { merchant_name: "Fresh Farm", item_name: "鸡蛋 30枚", amount: 60, invoice_date: `${m0}-10` },
      { merchant_name: "fresh farm", item_name: "鸡蛋 30枚", amount: 62, invoice_date: `${m0}-20` },
      { merchant_name: "Fresh Farm", item_name: "鸡蛋 30枚", amount: 64, invoice_date: `${m1}-05` },
      { merchant_name: "Other Shop", item_name: "牛奶 1L", amount: 10, invoice_date: `${m0}-11` },
      { merchant_name: "Other Shop", item_name: "牛奶 1L", amount: 12, invoice_date: `${m1}-11` },
    ],
  };
}

describe("供应商价格历史路由", () => {
  it("别人的项目返回 404", async () => {
    const res = await get(`/projects/${PROJECT_ID}/price-history`, { owned: false });

    expect(res.status).toBe(404);
  });

  it("months 越界返回 400", async () => {
    for (const bad of ["0", "25", "abc", "1.5"]) {
      const res = await get(`/projects/${PROJECT_ID}/price-history?months=${bad}`);
      expect(res.status).toBe(400);
    }
  });

  it("响应带上币种与计价口径", async () => {
    const res = await get(`/projects/${PROJECT_ID}/price-history`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      currency: string;
      basis: string;
      months: string[];
      items: unknown[];
    };
    expect(body.currency).toBe("CNY");
    // 账单没有数量列，前端必须把「按整行金额」显示出来
    expect(body.basis).toBe("line_amount");
    expect(body.months).toHaveLength(6);
    expect(body.items).toEqual([]);
  });

  it("按供应商归一化后聚合，并给出环比", async () => {
    const { m0, m1, rows } = fixture();
    const res = await get(`/projects/${PROJECT_ID}/price-history?months=3`, { rows });

    const body = (await res.json()) as {
      months: string[];
      items: Array<{
        item_name: string;
        merchant_name: string;
        occurrences: number;
        months: Array<{ month: string; total: number | null; avg: number | null; count: number }>;
        change_amount: number | null;
        change_pct: number | null;
      }>;
    };

    expect(body.months).toEqual(monthKeys(3));

    const eggs = body.items.find((i) => i.item_name === "鸡蛋 30枚");
    expect(eggs).toBeDefined();
    expect(eggs!.occurrences).toBe(3);
    expect(eggs!.months[0]).toMatchObject({ month: m0, total: 122, avg: 61, count: 2 });
    expect(eggs!.months[1]).toMatchObject({ month: m1, total: 64, avg: 64, count: 1 });
    // 本月没有数据，补 null 而不是缺一段，前端 X 轴才对得上
    expect(eggs!.months[2]).toMatchObject({ total: null, avg: null, count: 0 });
    expect(eggs!.change_amount).toBe(3);
    expect(eggs!.change_pct).toBe(4.92);
  });

  it("只在出账记录里取数", async () => {
    const { app, env, sqls } = makeApp();
    const res = await app.request(`/projects/${PROJECT_ID}/price-history`, {}, env);

    expect(res.status).toBe(200);
    const query = sqls.find((s) => s.includes("FROM invoice_records")) ?? "";
    expect(query).toContain("direction = 'out'");
    expect(query).toContain("item_name IS NOT NULL");
  });

  it("合并发票明细与对账单行，排除红票与非商品行", async () => {
    const { app, env, sqls } = makeApp();
    const res = await app.request(`/projects/${PROJECT_ID}/price-history`, {}, env);

    expect(res.status).toBe(200);
    const query = sqls.find((s) => s.includes("invoice_record_lines")) ?? "";
    expect(query).toContain("UNION ALL");
    expect(query).toContain("line_type = 'item'");
    // 红票是抵扣，不能参与价格曲线
    expect(query).toContain("COALESCE(r.invoice_status, 'normal') <> 'red'");
    expect(query).toContain("COALESCE(invoice_status, 'normal') <> 'red'");
  });

  it("merchant 参数按归一化后的供应商名过滤", async () => {
    const { rows } = fixture();
    const res = await get(
      `/projects/${PROJECT_ID}/price-history?months=3&merchant=${encodeURIComponent("  FRESH   farm ")}`,
      { rows }
    );

    const body = (await res.json()) as { items: Array<{ item_name: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.item_name).toBe("鸡蛋 30枚");
  });
});
