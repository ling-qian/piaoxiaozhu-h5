/**
 * 会计工作台的接口边界。
 *
 * 这里测的不是算得对不对（纯函数有自己的单测），而是**谁能进**：
 * 非会计账号必须 403，会计读非名下客户必须 404，月份写错必须 400。
 * 这几条漏一条，就等于把客户的账本开给了不该看的人。
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import accountantRoutes from "./accountant";
import partnerRoutes from "./partner";

const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";

interface State {
  partner?: { code: string; name: string; email: string | null; user_id: string | null; status: string } | null;
  hasReferral?: boolean;
  project?: { id: string; name: string; currency: string | null } | null;
  latestMonth?: string | null;
  records?: Record<string, unknown>[];
  snapshot?: { share_token: string; created_at: string } | null;
  clients?: Record<string, unknown>[];
  stats?: Record<string, unknown>[];
  latestRows?: Record<string, unknown>[];
  shareRows?: Record<string, unknown>[];
}

function makeDb(state: State) {
  const db = {
    prepare(sql: string) {
      return {
        bind(..._args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM partners WHERE user_id")) return state.partner ?? null;
              if (sql.includes("FROM partners WHERE code")) return state.partner ?? null;
              if (sql.includes("FROM referrals")) return state.hasReferral ? { user_id: CLIENT_ID } : null;
              if (sql.includes("FROM projects")) return state.project ?? null;
              if (sql.includes("MAX(substr(invoice_date")) return { m: state.latestMonth ?? null };
              if (sql.includes("FROM report_snapshots")) return state.snapshot ?? null;
              return null;
            },
            async all() {
              if (sql.includes("FROM referrals r")) return { results: state.clients ?? [] };
              if (sql.includes("COUNT(*) AS record_count")) return { results: state.stats ?? [] };
              if (sql.includes("AS latest_month")) return { results: state.latestRows ?? [] };
              if (sql.includes("share_token FROM report_snapshots")) return { results: state.shareRows ?? [] };
              if (sql.includes("FROM invoice_records")) return { results: state.records ?? [] };
              return { results: [] };
            },
            async run() {
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
    async batch(statements: unknown[]) {
      return statements.map(() => ({ success: true, meta: { changes: 1 } }));
    },
  };
  return db as unknown as D1Database;
}

function makeApp(user: Record<string, unknown>, state: State = {}) {
  const app = new Hono<{ Bindings: Env; Variables: { user: never } }>();
  app.use("*", async (c, next) => {
    c.set("user", user as never);
    await next();
  });
  app.route("/", accountantRoutes);
  app.route("/", partnerRoutes);
  app.onError(errorHandler);

  const env = { DB: makeDb(state), JWT_SECRET: "test" } as unknown as Env;
  return { app, env };
}

const accountant = (overrides: Record<string, unknown> = {}) => ({
  id: "u-acct",
  email: "acct@example.com",
  role: "accountant",
  plan_code: "free",
  plan_expires_at: null,
  ...overrides,
});

const partner = { code: "ABC123", name: "王会计", email: null, user_id: "u-acct", status: "active" };

function get(path: string, user: Record<string, unknown>, state: State) {
  const { app, env } = makeApp(user, state);
  return app.request(path, {}, env);
}

describe("会计工作台的访问边界", () => {
  it("普通账号看客户列表返回 403", async () => {
    const res = await get("/accountant/clients", accountant({ role: "owner" }), { partner });

    expect(res.status).toBe(403);
  });

  it("没绑定合作会计时不能看客户列表", async () => {
    const res = await get("/accountant/clients", accountant(), { partner: null });

    expect(res.status).toBe(403);
  });

  it("月份写错返回 400", async () => {
    const res = await get("/accountant/clients?month=2026-1", accountant(), { partner });

    expect(res.status).toBe(400);
  });

  it("客户列表带打码邮箱与分享路径", async () => {
    const res = await get("/accountant/clients?month=2026-10", accountant(), {
      partner,
      clients: [
        {
          user_id: CLIENT_ID,
          nickname: "阿强茶餐厅",
          email: "akiang@example.com",
          joined_at: "2026-09-12T08:00:00Z",
          project_id: PROJECT_ID,
          project_name: "总店",
          currency: "USD",
          project_created_at: "2026-09-12T08:00:00Z",
        },
      ],
      stats: [{ project_id: PROJECT_ID, record_count: 128, expense_total: 8420.55 }],
      latestRows: [{ project_id: PROJECT_ID, latest_month: "2026-10" }],
      shareRows: [{ project_id: PROJECT_ID, share_token: "abcdefabcdefabcdefabcdefabcdef12" }],
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.partner).toEqual({ code: "ABC123", name: "王会计" });
    expect(body.clients[0].email).toBe("a***@example.com");
    expect(body.clients[0].projects[0]).toMatchObject({
      record_count: 128,
      expense_total: 8420.55,
      latest_month: "2026-10",
      has_share: true,
      share_path: "/share/abcdefabcdefabcdefabcdefabcdef12?ref=ABC123",
    });
  });

  it("会计读非名下客户返回 404", async () => {
    const res = await get(`/accountant/clients/${CLIENT_ID}/pack`, accountant(), {
      partner,
      hasReferral: false,
    });

    expect(res.status).toBe(404);
  });

  it("只读交付包与客户自己看到的口径一致", async () => {
    const res = await get(`/accountant/clients/${CLIENT_ID}/pack?month=2026-10`, accountant(), {
      partner,
      hasReferral: true,
      project: { id: PROJECT_ID, name: "总店", currency: "USD" },
      records: [
        { id: "r1", direction: "expense", amount: 42.5, tax_amount: 0, invoice_date: "2026-10-03", merchant_name: "Sysco", category_l1: "食材采购", category_l2: "蔬菜", invoice_no: null, invoice_code: null, file_id: "f1", reason: null },
        { id: "r2", direction: "income", amount: 1250, tax_amount: 0, invoice_date: "2026-10-05", merchant_name: "堂食", category_l1: null, category_l2: null, invoice_no: null, invoice_code: null, file_id: null, reason: null },
      ],
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.project_name).toBe("总店");
    expect(body.summary.expense).toBe(42.5);
    expect(body.summary.income).toBe(1250);
  });
});

describe("QuickBooks CSV", () => {
  it("带 BOM、支出为负、文件名按月", async () => {
    const res = await get(`/accountant/clients/${CLIENT_ID}/pack/qb-csv?month=2026-10`, accountant(), {
      partner,
      hasReferral: true,
      project: { id: PROJECT_ID, name: "总店", currency: "USD" },
      records: [
        { id: "r1", direction: "expense", amount: 42.5, tax_amount: null, invoice_date: "2026-10-03", merchant_name: "Sysco", category_l1: "食材采购", category_l2: "蔬菜", invoice_no: "INV-8891", invoice_code: null, file_id: null, reason: null },
      ],
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("quickbooks-2026-10.csv");
    // Response.text() 会按规范吃掉 BOM，只能看原始字节
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const body = new TextDecoder().decode(bytes);
    expect(body).toContain("Sysco · 蔬菜 · INV-8891,-42.50");
  });

  it("format=full 多三列", async () => {
    const res = await get(
      `/accountant/clients/${CLIENT_ID}/pack/qb-csv?month=2026-10&format=full`,
      accountant(),
      {
        partner,
        hasReferral: true,
        project: { id: PROJECT_ID, name: "总店", currency: "USD" },
        records: [
          { id: "r1", direction: "expense", amount: 42.5, tax_amount: null, invoice_date: "2026-10-03", merchant_name: "Sysco", category_l1: "食材采购", category_l2: "蔬菜", invoice_no: "INV-8891", invoice_code: null, file_id: null, reason: null },
        ],
      }
    );

    const body = await res.text();
    expect(body.split("\r\n")[0]).toContain("Vendor,Class,Account");
  });
});

describe("邀请码认领", () => {
  function claim(user: Record<string, unknown>, state: State, code = "ABC123") {
    const { app, env } = makeApp(user, state);
    return app.request(
      "/partner/claim",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
      env
    );
  }

  it("未绑定时认领成功", async () => {
    const res = await claim(accountant({ role: "owner" }), {
      partner: { code: "ABC123", name: "王会计", email: null, user_id: null, status: "active" },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ code: "ABC123", name: "王会计", claimed: true });
  });

  it("已被其他账号认领返回 409", async () => {
    const res = await claim(accountant(), {
      partner: { code: "ABC123", name: "王会计", email: null, user_id: "u-other", status: "active" },
    });

    expect(res.status).toBe(409);
  });

  it("邮箱与预留值不一致返回 403", async () => {
    const res = await claim(accountant(), {
      partner: { code: "ABC123", name: "王会计", email: "boss@example.com", user_id: null, status: "active" },
    });

    expect(res.status).toBe(403);
  });

  it("码不存在返回 404", async () => {
    const res = await claim(accountant(), { partner: null });

    expect(res.status).toBe(404);
  });

  it("已绑定到自己的账号重复认领是幂等的", async () => {
    const res = await claim(accountant(), { partner });

    expect(res.status).toBe(200);
  });
});
