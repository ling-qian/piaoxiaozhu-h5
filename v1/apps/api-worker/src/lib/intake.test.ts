/**
 * 收票回执的读写与聚合。
 *
 * 回执表是「收到过什么」的唯一事实来源，失败/跳过都必须留痕；
 * 这里锁住默认状态、字段顺序和月度计数的口径。
 */

import { describe, expect, it } from "vitest";

import {
  countLinkReceipts,
  findFileByHash,
  finishIntake,
  intakeStatusOf,
  recordIntake,
  sha256Hex,
  summarizeIntake,
} from "./intake";

interface Prepared {
  sql: string;
  args: unknown[];
}

function fakeDb(responses: {
  counts?: Array<{ status: string; n: number }>;
  recent?: unknown[];
  file?: { id: string; file_key: string } | null;
  count?: number;
}) {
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
        async run() {
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes("FROM invoice_files")) return responses.file ?? null;
          if (sql.includes("COUNT(*) AS n FROM intake_receipts")) {
            return { n: responses.count ?? 0 };
          }
          return null;
        },
        async all() {
          if (sql.includes("GROUP BY status")) return { results: responses.counts ?? [] };
          return { results: responses.recent ?? [] };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

describe("sha256Hex", () => {
  it("输出稳定的十六进制摘要", async () => {
    const bytes = new TextEncoder().encode("abc");
    expect(await sha256Hex(bytes.buffer as ArrayBuffer)).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("intakeStatusOf", () => {
  it("把识别结果映射成回执状态", () => {
    expect(intakeStatusOf("created")).toBe("recognized");
    expect(intakeStatusOf("needs_review")).toBe("needs_review");
    expect(intakeStatusOf("failed")).toBe("failed");
    expect(intakeStatusOf("skipped")).toBe("skipped");
  });
});

describe("recordIntake / finishIntake", () => {
  it("默认写 received，并保留邮件元数据", async () => {
    const { db, prepared } = fakeDb({});
    const id = await recordIntake(db, {
      userId: "user-1",
      projectId: "project-1",
      channel: "email",
      originalName: "a.pdf",
      contentKind: "pdf",
      messageId: "msg-1",
      fromAddr: "client@example.com",
      subject: "11月票据",
    });

    expect(id).toBeTruthy();
    const insert = prepared[0]!;
    expect(insert.sql).toContain("INSERT INTO intake_receipts");
    expect(insert.args).toHaveLength(14);
    expect(insert.args).toContain("received");
    expect(insert.args).toContain("msg-1");
    expect(insert.args).toContain("client@example.com");
    expect(insert.args).toContain("11月票据");
  });

  it("完成后更新状态、文件与记录", async () => {
    const { db, prepared } = fakeDb({});
    await finishIntake(db, "receipt-1", {
      status: "recognized",
      fileId: "file-1",
      recordId: "record-1",
    });

    const update = prepared[0]!;
    expect(update.sql).toContain("UPDATE intake_receipts");
    expect(update.args.slice(0, 4)).toEqual(["recognized", "file-1", "record-1", null]);
    expect(update.args.at(-1)).toBe("receipt-1");
  });
});

describe("findFileByHash", () => {
  it("空哈希不查库", async () => {
    const { db, prepared } = fakeDb({});
    expect(await findFileByHash(db, "user-1", "project-1", "")).toBeNull();
    expect(prepared).toHaveLength(0);
  });

  it("同一项目内按哈希查已收文件", async () => {
    const { db, prepared } = fakeDb({ file: { id: "file-1", file_key: "k" } });
    const hit = await findFileByHash(db, "user-1", "project-1", "abc");
    expect(hit?.id).toBe("file-1");
    expect(prepared[0]!.args).toEqual(["user-1", "project-1", "abc"]);
  });
});

describe("summarizeIntake", () => {
  it("按状态计数，未知状态不计入分类但计入总数", async () => {
    const { db } = fakeDb({
      counts: [
        { status: "recognized", n: 2 },
        { status: "failed", n: 1 },
        { status: "unknown", n: 5 },
      ],
      recent: [],
    });

    const summary = await summarizeIntake(db, "user-1", "project-1", "2026-11");
    expect(summary.month).toBe("2026-11");
    expect(summary.total).toBe(8);
    expect(summary.counts.recognized).toBe(2);
    expect(summary.counts.failed).toBe(1);
    expect(summary.counts.received).toBe(0);
  });
});

describe("countLinkReceipts", () => {
  it("带起始时间时只数窗口内", async () => {
    const { db, prepared } = fakeDb({ count: 3 });
    expect(await countLinkReceipts(db, "link-1", "2026-11-30T00:00:00Z")).toBe(3);
    expect(prepared[0]!.args).toEqual(["link-1", "2026-11-30T00:00:00Z"]);
  });

  it("不带起始时间时数累计", async () => {
    const { db, prepared } = fakeDb({ count: 7 });
    expect(await countLinkReceipts(db, "link-1")).toBe(7);
    expect(prepared[0]!.args).toEqual(["link-1"]);
  });
});
