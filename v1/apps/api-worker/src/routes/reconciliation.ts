/**
 * 送货/退货/补送勾稽。
 *
 * 单据与行项目都限定本项目；退货只能关联红票行，送货/补送只能关联普通发票行。
 * 差异只做提示，不改会计记录。
 */
import { Hono } from "hono";

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { badRequest, isUuid, notFound } from "../lib/http";
import {
  DELIVERY_KINDS,
  autoMatchNote,
  createDeliveryNote,
  deleteDeliveryNote,
  linkDeliveryLine,
  loadInvoiceLineCandidates,
  loadReconciliation,
  normalizeDeliveryLines,
  rematchProject,
  unlinkDeliveryLine,
  type DeliveryKind,
} from "../lib/delivery-notes";
import { assertProject } from "./pack";

const router = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();

function asKind(v: unknown): DeliveryKind {
  const kind = String(v ?? "");
  if (!DELIVERY_KINDS.includes(kind as DeliveryKind)) {
    throw badRequest("kind 应为 delivery / return / redelivery");
  }
  return kind as DeliveryKind;
}

function asDate(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const date = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest("日期格式应为 YYYY-MM-DD");
  return date;
}

router.get("/projects/:projectId/reconciliation", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  await assertProject(c.env.DB, projectId, u.id);
  return c.json(await loadReconciliation(c.env.DB, u.id, projectId));
});

router.post("/projects/:projectId/delivery-notes", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  await assertProject(c.env.DB, projectId, u.id);

  const body = await c.req.json<any>().catch(() => ({}));
  const kind = asKind(body?.kind);
  const lines = normalizeDeliveryLines(body?.lines);
  if (lines.length === 0) throw badRequest("至少需要一条有效的商品行");

  const merchantName = body?.merchant_name ? String(body.merchant_name).trim().slice(0, 200) : null;
  const noteNo = body?.note_no ? String(body.note_no).trim().slice(0, 100) : null;
  const noteDate = asDate(body?.note_date);
  const note = body?.note ? String(body.note).slice(0, 300) : null;
  const lineSum = lines.reduce((s, l) => s + (l.amount ?? 0), 0);
  const amount =
    body?.amount === undefined || body?.amount === null || body?.amount === ""
      ? Math.round(lineSum * 100) / 100
      : Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0) throw badRequest("单据金额不合法");

  const created = await createDeliveryNote(c.env.DB, {
    userId: u.id,
    projectId,
    kind,
    merchantName,
    noteNo,
    noteDate,
    amount,
    note,
    lines,
  });
  const matched = await autoMatchNote(c.env.DB, u.id, created.id);
  return c.json({ id: created.id, line_count: created.lineCount, matched }, 201);
});

router.post("/projects/:projectId/reconciliation/rematch", async (c) => {
  const u = c.get("user");
  const projectId = c.req.param("projectId");
  if (!isUuid(projectId)) throw notFound("Project not found");

  await assertProject(c.env.DB, projectId, u.id);
  const matched = await rematchProject(c.env.DB, u.id, projectId);
  return c.json({ ok: true, matched });
});

router.delete("/delivery-notes/:id", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Delivery note not found");

  const ok = await deleteDeliveryNote(c.env.DB, u.id, id);
  if (!ok) throw notFound("Delivery note not found");
  return c.body(null, 204);
});

router.get("/delivery-lines/:id/candidates", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Delivery line not found");

  const line = await c.env.DB.prepare(
    `SELECT dl.project_id, n.kind
       FROM delivery_note_lines dl
       JOIN delivery_notes n ON n.id = dl.note_id
      WHERE dl.id = ? AND dl.user_id = ?`
  )
    .bind(id, u.id)
    .first<{ project_id: string; kind: DeliveryKind }>();
  if (!line) throw notFound("Delivery line not found");

  const keyword = (c.req.query("q") ?? "").trim();
  const items = await loadInvoiceLineCandidates(
    c.env.DB,
    u.id,
    line.project_id,
    keyword,
    line.kind
  );
  return c.json({ items });
});

router.post("/delivery-lines/:id/link", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Delivery line not found");

  const body = await c.req.json<any>().catch(() => ({}));
  const invoiceLineId = String(body?.invoice_line_id ?? "");
  if (!isUuid(invoiceLineId)) throw badRequest("invoice_line_id 不合法");

  const ok = await linkDeliveryLine(c.env.DB, u.id, id, invoiceLineId);
  if (!ok) throw badRequest("无法关联：请确认单据类型、项目与发票行是否匹配");
  return c.json({ ok: true });
});

router.delete("/delivery-lines/:id/link", async (c) => {
  const u = c.get("user");
  const id = c.req.param("id");
  if (!isUuid(id)) throw notFound("Delivery line not found");

  const ok = await unlinkDeliveryLine(c.env.DB, u.id, id);
  if (!ok) throw notFound("Delivery line not found");
  return c.body(null, 204);
});

export default router;
