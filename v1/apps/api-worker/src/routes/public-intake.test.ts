/**
 * 客户免登录收票页。
 *
 * 这是唯一无需登录就能写数据（经 OCR 扣积分）的入口，
 * 所以坏令牌、过期/撤销、超大文件、限流、文件去重、积分不足都要有回归。
 */

import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../env";
import { errorHandler } from "../lib/http";
import { ingestReceiptImage, ingestReceiptPdf } from "../lib/inbound";
import publicIntakeRoutes from "./public-intake";

vi.mock("../lib/inbound", () => ({
  ingestReceiptImage: vi.fn(),
  ingestReceiptPdf: vi.fn(),
}));

const TOKEN = "a".repeat(64);

function makeDb(options: {
  link?: Record<string, unknown> | null;
  fileExists?: boolean;
  counts?: number[];
} = {}) {
  const prepared: Array<{ sql: string; args: unknown[] }> = [];
  const counts = [...(options.counts ?? [])];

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
        async run() {
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes("FROM intake_links l")) {
            return options.link === undefined
              ? {
                  id: "link-1",
                  user_id: "user-1",
                  project_id: "project-1",
                  project_name: "总店",
                  expires_at: "2099-01-01T00:00:00.000Z",
                  revoked_at: null,
                }
              : options.link;
          }
          if (sql.includes("FROM invoice_files")) {
            return options.fileExists ? { id: "file-1", file_key: "k" } : null;
          }
          if (sql.includes("COUNT(*) AS n FROM intake_receipts")) {
            return { n: counts.shift() ?? 0 };
          }
          if (sql.includes("FROM invoice_records")) return { n: 0 };
          if (sql.includes("FROM users")) {
            return { id: "user-1", email: "owner@example.com" };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

function makeApp(options: Parameters<typeof makeDb>[0] = {}) {
  const { db, prepared } = makeDb(options);
  const app = new Hono<{ Bindings: Env }>();
  app.route("/api", publicIntakeRoutes);
  app.onError(errorHandler);
  return { app, env: { DB: db } as unknown as Env, prepared };
}

function formWith(file: File) {
  const form = new FormData();
  form.append("file", file);
  return form;
}

beforeEach(() => {
  vi.mocked(ingestReceiptImage).mockReset();
  vi.mocked(ingestReceiptPdf).mockReset();
});

describe("GET /api/public/intake/:token", () => {
  it("令牌格式不对直接 404，不查库", async () => {
    const { app, env, prepared } = makeApp();
    const res = await app.request("/api/public/intake/not-a-token", {}, env);
    expect(res.status).toBe(404);
    expect(prepared).toHaveLength(0);
  });

  it("已撤销的链接不可用", async () => {
    const { app, env } = makeApp({
      link: {
        id: "link-1",
        user_id: "user-1",
        project_id: "project-1",
        project_name: "总店",
        expires_at: "2099-01-01T00:00:00.000Z",
        revoked_at: "2026-11-01T00:00:00.000Z",
      },
    });
    const res = await app.request(`/api/public/intake/${TOKEN}`, {}, env);
    expect(res.status).toBe(404);
  });

  it("过期链接不可用", async () => {
    const { app, env } = makeApp({
      link: {
        id: "link-1",
        user_id: "user-1",
        project_id: "project-1",
        project_name: "总店",
        expires_at: "2020-01-01T00:00:00.000Z",
        revoked_at: null,
      },
    });
    const res = await app.request(`/api/public/intake/${TOKEN}`, {}, env);
    expect(res.status).toBe(404);
  });

  it("有效链接只返回计数与回执，不含金额", async () => {
    const { app, env } = makeApp();
    const res = await app.request(`/api/public/intake/${TOKEN}`, {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.project_name).toBe("总店");
    expect(body).toHaveProperty("counts");
    expect(body).toHaveProperty("outstanding_count", 0);
    expect(JSON.stringify(body)).not.toContain("amount");
  });
});

describe("POST /api/public/intake/:token/upload", () => {
  it("只接受图片或 PDF", async () => {
    const { app, env } = makeApp();
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["hello"], "note.txt", { type: "text/plain" })) },
      env
    );
    expect(res.status).toBe(400);
    expect(ingestReceiptImage).not.toHaveBeenCalled();
  });

  it("超过 15MB 直接拒绝", async () => {
    const { app, env } = makeApp();
    const big = new File([new Uint8Array(15 * 1024 * 1024 + 1)], "big.jpg", { type: "image/jpeg" });
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(big) },
      env
    );
    expect(res.status).toBe(400);
    expect(ingestReceiptImage).not.toHaveBeenCalled();
  });

  it("同一文件已收过时跳过，不重复识别", async () => {
    const { app, env } = makeApp({ fileExists: true });
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["same"], "a.jpg", { type: "image/jpeg" })) },
      env
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "duplicate" });
    expect(ingestReceiptImage).not.toHaveBeenCalled();
  });

  it("当天超过 20 份时返回 429", async () => {
    const { app, env } = makeApp({ counts: [20, 0] });
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["x"], "a.jpg", { type: "image/jpeg" })) },
      env
    );
    expect(res.status).toBe(429);
  });

  it("累计超过 100 份时返回 429", async () => {
    const { app, env } = makeApp({ counts: [0, 100] });
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["x"], "a.jpg", { type: "image/jpeg" })) },
      env
    );
    expect(res.status).toBe(429);
  });

  it("积分不足映射为 402，客户只看到联系会计", async () => {
    vi.mocked(ingestReceiptImage).mockResolvedValue({
      status: "skipped",
      reason: "no_points",
    });
    const { app, env } = makeApp();
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["x"], "a.jpg", { type: "image/jpeg" })) },
      env
    );
    expect(res.status).toBe(402);
  });

  it("图片走图片识别并回写回执", async () => {
    vi.mocked(ingestReceiptImage).mockResolvedValue({
      status: "created",
      recordId: "record-1",
      fileId: "file-1",
    });
    const { app, env, prepared } = makeApp();
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["x"], "a.jpg", { type: "image/jpeg" })) },
      env
    );

    expect(res.status).toBe(200);
    expect(ingestReceiptImage).toHaveBeenCalledWith(
      env,
      expect.objectContaining({ id: "user-1" }),
      "project-1",
      expect.any(ArrayBuffer),
      "a.jpg",
      "image/jpeg",
      "link"
    );
    expect(ingestReceiptPdf).not.toHaveBeenCalled();

    const finish = prepared.find((p) => p.sql.includes("UPDATE intake_receipts"));
    expect(finish?.args.slice(0, 3)).toEqual(["recognized", "file-1", "record-1"]);
  });

  it("PDF 走 PDF 识别", async () => {
    vi.mocked(ingestReceiptPdf).mockResolvedValue({ status: "needs_review", reason: "encrypted" });
    const { app, env } = makeApp();
    const res = await app.request(
      `/api/public/intake/${TOKEN}/upload`,
      { method: "POST", body: formWith(new File(["%PDF"], "a.pdf", { type: "application/pdf" })) },
      env
    );

    expect(res.status).toBe(200);
    expect(ingestReceiptPdf).toHaveBeenCalled();
    expect(ingestReceiptImage).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ status: "needs_review", error_code: "encrypted" });
  });
});
