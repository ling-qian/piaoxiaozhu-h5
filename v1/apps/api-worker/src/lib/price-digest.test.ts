/**
 * 涨价周报的回归。
 *
 * 固定一个周一，避免用例依赖跑测试当天；D1 与 Resend 都用替身，
 * 只验证「发不发、发给谁、正文写什么、失败会不会留下去重记录」。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../env";
import {
  buildPriceDigestEmail,
  maybeRunScheduledPriceDigest,
  runPriceDigest,
  type PriceDigestProject,
} from "./price-digest";

const MONDAY = new Date("2026-11-30T13:00:00Z");
const PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Main St Kitchen",
  currency: "USD",
};
const USER = { id: "user-1", email: "owner@example.com" };

interface FakeOpts {
  users?: unknown[];
  projects?: unknown[];
  rows?: Record<string, unknown[]>;
  /** true 时模拟当周已发过（INSERT OR IGNORE 不生效） */
  dedupe?: boolean;
  logs?: unknown[][];
  deletes?: unknown[][];
}

function makeDb(opts: FakeOpts = {}): D1Database {
  const {
    users = [USER],
    projects = [PROJECT],
    rows = {},
    dedupe = false,
    logs = [],
    deletes = [],
  } = opts;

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
          if (sql.includes("FROM users")) return { results: users };
          if (sql.includes("FROM projects")) return { results: projects };
          if (sql.includes("FROM invoice_records")) {
            return { results: rows[String(stmt.args[0])] ?? [] };
          }
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          if (sql.includes("INSERT OR IGNORE INTO digest_logs")) {
            logs.push(stmt.args);
            return { meta: { changes: dedupe ? 0 : 1 } };
          }
          if (sql.includes("DELETE FROM digest_logs")) {
            deletes.push(stmt.args);
          }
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

function stubFetch(status = 200) {
  const mock = vi.fn(async () => new Response("{}", { status }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

function sentPayload(mock: ReturnType<typeof stubFetch>, index = 0): any {
  const call = mock.mock.calls[index] as unknown as [string, RequestInit];
  return JSON.parse(String(call[1].body));
}

/** 两次进货：60/30=2 → 66/30=2.2，最近一次在 7 天内 */
const INCREASE_ROWS = [
  { merchant_name: "Sysco", item_name: "鸡蛋", amount: 60, quantity: 30, unit: "枚", invoice_date: "2026-11-18" },
  { merchant_name: "Sysco", item_name: "鸡蛋", amount: 66, quantity: 30, unit: "枚", invoice_date: "2026-11-25" },
];

const DECREASE_ROWS = [
  { merchant_name: "Sysco", item_name: "牛奶", amount: 20, invoice_date: "2026-11-19" },
  { merchant_name: "Sysco", item_name: "牛奶", amount: 18, invoice_date: "2026-11-26" },
];

beforeEach(() => {
  stubFetch();
});
afterEach(() => vi.unstubAllGlobals());

describe("buildPriceDigestEmail", () => {
  const projects: PriceDigestProject[] = [
    {
      ...PROJECT,
      items: [
        {
          item_name: "Eggs <30>",
          merchant_name: "Sysco & Co",
          unit: "枚",
          latest: { date: "2026-11-25", price: 2.2, quantity: 30, unit: "枚" },
          previous: { date: "2026-11-18", price: 2, quantity: 30, unit: "枚" },
          change_amount: 0.2,
          change_pct: 10,
        },
      ],
    },
  ];

  it("主题报出涨价数量，正文写清涨前涨后并转义用户内容", () => {
    const mail = buildPriceDigestEmail({
      projects,
      baseUrl: "https://app.example.com",
      unsubUrl: "https://app.example.com/u",
    });

    expect(mail.subject).toBe("1 supplier price increase this week");
    expect(mail.html).toContain("Eggs &lt;30&gt;");
    expect(mail.html).toContain("Sysco &amp; Co");
    expect(mail.html).toContain("$2.00 / 枚");
    expect(mail.html).toContain("$2.20 / 枚");
    expect(mail.html).toContain("+10%");
    expect(mail.html).toContain(`${PROJECT.id}/price-history`);
    expect(mail.text).toContain("Eggs <30> at Sysco & Co: $2.00 / 枚 → $2.20 / 枚 (+10%), Nov 25");
  });

  it("多条涨价用复数，单价小于 1 时保留 4 位小数", () => {
    const mail = buildPriceDigestEmail({
      projects: [
        {
          ...projects[0]!,
          items: [
            projects[0]!.items[0]!,
            {
              ...projects[0]!.items[0]!,
              item_name: "Bread",
              unit: "each",
              latest: { date: "2026-11-25", price: 0.125, quantity: 1, unit: "each" },
              previous: { date: "2026-11-18", price: 0.1, quantity: 1, unit: "each" },
              change_pct: 25,
            },
          ],
        },
      ],
      baseUrl: "https://app.example.com",
      unsubUrl: "https://app.example.com/u",
    });

    expect(mail.subject).toBe("2 supplier price increases this week");
    expect(mail.html).toContain("$0.1250 / each");
  });
});

describe("runPriceDigest", () => {
  it("只发改涨价的商品，按单价确认不了涨价的不发", async () => {
    const logs: unknown[][] = [];
    const db = makeDb({
      rows: {
        [PROJECT.id]: [
          ...INCREASE_ROWS,
          ...DECREASE_ROWS,
          // 整行金额涨了，但没有数量，无法确认是单价上涨
          { merchant_name: "Sysco", item_name: "纸巾", amount: 10, invoice_date: "2026-11-17" },
          { merchant_name: "Sysco", item_name: "纸巾", amount: 12, invoice_date: "2026-11-24" },
        ],
      },
      logs,
    });
    const mock = stubFetch();

    const result = await runPriceDigest(makeEnv(db), { now: MONDAY });

    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 });
    const payload = sentPayload(mock);
    expect(payload.to).toEqual(["owner@example.com"]);
    expect(payload.subject).toBe("1 supplier price increase this week");
    expect(payload.text).toContain("鸡蛋");
    expect(payload.text).not.toContain("牛奶");
    expect(payload.text).not.toContain("纸巾");
    expect(logs[0]).toEqual(["user-1", "2026-11-30", MONDAY.toISOString()]);
  });

  it("没有涨价的一周不发邮件", async () => {
    const db = makeDb({ rows: { [PROJECT.id]: DECREASE_ROWS } });
    const mock = stubFetch();

    const result = await runPriceDigest(makeEnv(db), { now: MONDAY });

    expect(result).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(mock).not.toHaveBeenCalled();
  });

  it("当周已经发过就跳过", async () => {
    const logs: unknown[][] = [];
    const db = makeDb({
      rows: { [PROJECT.id]: INCREASE_ROWS },
      dedupe: true,
      logs,
    });
    const mock = stubFetch();

    const result = await runPriceDigest(makeEnv(db), { now: MONDAY });

    expect(result).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(mock).not.toHaveBeenCalled();
    expect(logs).toHaveLength(1);
  });

  it("发送失败时删掉去重记录并计入 failed", async () => {
    const deletes: unknown[][] = [];
    const db = makeDb({ rows: { [PROJECT.id]: INCREASE_ROWS }, deletes });
    stubFetch(500);

    const result = await runPriceDigest(makeEnv(db), { now: MONDAY });

    expect(result).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(deletes[0]).toEqual(["user-1", "2026-11-30"]);
  });

  it("没有邮箱的用户直接跳过", async () => {
    const db = makeDb({
      users: [{ ...USER, email: null }],
      rows: { [PROJECT.id]: INCREASE_ROWS },
    });
    const mock = stubFetch();

    const result = await runPriceDigest(makeEnv(db), { now: MONDAY });

    expect(result).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("maybeRunScheduledPriceDigest", () => {
  it("只在周一 13:00 UTC 触发", async () => {
    const db = makeDb({ rows: { [PROJECT.id]: INCREASE_ROWS } });
    const env = makeEnv(db);
    const mock = stubFetch();

    await maybeRunScheduledPriceDigest(env, new Date("2026-11-30T12:00:00Z")); // 周一 12 点
    await maybeRunScheduledPriceDigest(env, new Date("2026-12-01T13:00:00Z")); // 周二
    expect(mock).not.toHaveBeenCalled();

    await maybeRunScheduledPriceDigest(env, MONDAY);
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
