/**
 * 红票/贷项：手动关联、候选搜索与待收提醒。
 *
 * 自动关联在创建记录时完成；这里只处理「自动没匹上」与「预期红票」的人工动作。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { CreditExpectationRow, UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import {
  creditSummary,
  linkRedRecord,
  unlinkRedRecord,
} from "../lib/credit";
import { currentMonth } from "../lib/pack";
import { nowIso } from "../lib/time";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

async function ownedRecord(
  db: D1Database,
  userId: string,
  id: string
): Promise<{ id: string; project_id: string; direction: string; invoice_status: string; amount: number | null; merchant_name: string | null; invoice_date: string | null }> {
  const row = await db
    .prepare(
      `SELECT id, project_id, direction, invoice_status, amount, merchant_name, invoice_date
         FROM invoice_records WHERE id = ? AND user_id = ?`
    )
    .bind(id, userId)
    .first<{
      id: string;
      project_id: string;
      direction: string;
      invoice_status: string;
      amount: number | null;
      merchant_name: string | null;
      invoice_date: string | null;
    }>();
  if (!row) throw notFound("Record not found");
  return row;
}

router.post("/records/:id/red-link", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const body = await c.req.json<any>().catch(() => ({}));
  const originalId = String(body?.related_record_id ?? "");
  if (!isUuid(originalId)) throw badRequest("related_record_id 不合法");

  const ok = await linkRedRecord(c.env.DB, u.id, id, originalId);
  if (!ok) throw badRequest("无法关联：请确认红票与原票都属于你，且原票不是红票");
  return c.json({ ok: true, related_record_id: originalId, related_match: "manual" });
});

router.delete("/records/:id/red-link", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const ok = await unlinkRedRecord(c.env.DB, u.id, id);
  if (!ok) throw notFound("Record not found");
  return c.body(null, 204);
});

router.get("/records/:id/credit-candidates", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const red = await ownedRecord(c.env.DB, u.id, id);
  if (red.invoice_status !== "red") throw badRequest("只有红票需要关联原票");

  const keyword = (c.req.query("q") ?? "").trim();
  const amount = Math.abs(Number(red.amount ?? 0));

  const where = [
    "r.user_id = ?",
    "r.id <> ?",
    "COALESCE(r.invoice_status, 'normal') = 'normal'",
    "r.direction = 'out'",
  ];
  const args: unknown[] = [u.id, id];
  if (keyword) {
    where.push("(r.merchant_name LIKE ? OR r.invoice_no LIKE ?)");
    args.push(`%${keyword}%`, `%${keyword}%`);
  }
  args.push(amount);

  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.merchant_name, r.amount, r.invoice_date, r.invoice_no,
            p.id AS project_id, p.name AS project_name
       FROM invoice_records r
       JOIN projects p ON p.id = r.project_id
      WHERE ${where.join(" AND ")}
      ORDER BY ABS(ABS(r.amount) - ?) ASC, COALESCE(r.invoice_date, '') DESC
      LIMIT 10`
  )
    .bind(...args)
    .all<{
      id: string;
      merchant_name: string | null;
      amount: number | null;
      invoice_date: string | null;
      invoice_no: string | null;
      project_id: string;
      project_name: string;
    }>();

  return c.json({ items: results ?? [] });
});

router.post("/records/:id/credit-expectation", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Record not found");

  const record = await ownedRecord(c.env.DB, u.id, id);
  if (record.invoice_status === "red") throw badRequest("红票不能标记待收红票");
  if (record.direction === "income") throw badRequest("收入不能标记待收红票");

  const body = await c.req.json<any>().catch(() => ({}));
  const expectedAmount =
    body?.expected_amount === null || body?.expected_amount === undefined
      ? null
      : Number(body.expected_amount);
  if (
    expectedAmount !== null &&
    (!Number.isFinite(expectedAmount) || expectedAmount < 0)
  ) {
    throw badRequest("预期金额不合法");
  }
  const expectedDate = body?.expected_date ? String(body.expected_date).slice(0, 10) : null;
  if (expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) {
    throw badRequest("expected_date 格式应为 YYYY-MM-DD");
  }
  const note = body?.note ? String(body.note).slice(0, 200) : null;
  const ts = nowIso();

  const open = await c.env.DB.prepare(
    `SELECT * FROM credit_expectations
      WHERE record_id = ? AND user_id = ? AND status = 'open' LIMIT 1`
  )
    .bind(id, u.id)
    .first<CreditExpectationRow>();

  if (open) {
    await c.env.DB.prepare(
      `UPDATE credit_expectations
          SET expected_amount = ?, expected_date = ?, note = ?, updated_at = ?
        WHERE id = ?`
    )
      .bind(expectedAmount, expectedDate, note, ts, open.id)
      .run();
    return c.json({
      ...open,
      expected_amount: expectedAmount,
      expected_date: expectedDate,
      note,
      updated_at: ts,
    });
  }

  const expectationId = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO credit_expectations
       (id, user_id, project_id, record_id, expected_amount, expected_date,
        status, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
  )
    .bind(
      expectationId,
      u.id,
      record.project_id,
      id,
      expectedAmount,
      expectedDate,
      note,
      ts,
      ts
    )
    .run();

  return c.json(
    {
      id: expectationId,
      record_id: id,
      expected_amount: expectedAmount,
      expected_date: expectedDate,
      status: "open",
      note,
      created_at: ts,
      updated_at: ts,
    },
    201
  );
});

router.patch("/credit-expectations/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Expectation not found");

  const existing = await c.env.DB.prepare(
    "SELECT * FROM credit_expectations WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<CreditExpectationRow>();
  if (!existing) throw notFound("Expectation not found");

  const body = await c.req.json<any>().catch(() => ({}));
  const expectedAmount =
    body?.expected_amount === undefined
      ? existing.expected_amount
      : body.expected_amount === null
        ? null
        : Number(body.expected_amount);
  if (
    expectedAmount !== null &&
    (!Number.isFinite(expectedAmount) || expectedAmount < 0)
  ) {
    throw badRequest("预期金额不合法");
  }
  const expectedDate =
    body?.expected_date === undefined
      ? existing.expected_date
      : body.expected_date === null
        ? null
        : String(body.expected_date).slice(0, 10);
  if (expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) {
    throw badRequest("expected_date 格式应为 YYYY-MM-DD");
  }
  const note = body?.note === undefined ? existing.note : body.note ? String(body.note).slice(0, 200) : null;

  await c.env.DB.prepare(
    `UPDATE credit_expectations
        SET expected_amount = ?, expected_date = ?, note = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`
  )
    .bind(expectedAmount, expectedDate, note, nowIso(), id, u.id)
    .run();

  return c.json({ ok: true });
});

router.delete("/credit-expectations/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Expectation not found");

  const existing = await c.env.DB.prepare(
    "SELECT id FROM credit_expectations WHERE id = ? AND user_id = ?"
  )
    .bind(id, u.id)
    .first<{ id: string }>();
  if (!existing) throw notFound("Expectation not found");

  await c.env.DB.prepare(
    "UPDATE credit_expectations SET status = 'cancelled', updated_at = ? WHERE id = ?"
  )
    .bind(nowIso(), id)
    .run();
  return c.body(null, 204);
});

router.get("/projects/:projectId/credit-summary", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  const owned = await c.env.DB.prepare(
    "SELECT id FROM projects WHERE id = ? AND user_id = ? AND status != 'deleted'"
  )
    .bind(projectId, u.id)
    .first<{ id: string }>();
  if (!owned) throw notFound("Project not found");

  const month = c.req.query("month") || currentMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest("month 格式应为 YYYY-MM");

  return c.json(await creditSummary(c.env.DB, u.id, projectId, month));
});

export default router;
