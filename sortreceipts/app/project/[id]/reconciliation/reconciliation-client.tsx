"use client";

/**
 * 送货/退货/补送勾稽。
 *
 * 三块内容：
 *   1. 登记单据：手动填供应商、日期与商品行，保存后自动匹配发票行。
 *   2. 已登记单据：每行显示匹配状态，可手工关联/解除。
 *   3. 差异：已送未开票、已开票未送、退货未红冲、数量差异、补送重复计费。
 *
 * 单据只是核对工具，不改发票与报表；所有操作完成后重新拉一次汇总。
 */

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import PageHeader from "@/components/page-header";
import { useToast } from "@/components/toast";
import { formatMoney } from "@/lib/currency";
import {
  createDeliveryNote,
  deleteDeliveryNote,
  getDeliveryLineCandidates,
  getReconciliation,
  linkDeliveryLine,
  rematchProject,
  unlinkDeliveryLine,
  type DeliveryKind,
  type DeliveryLineView,
  type DeliveryNoteView,
  type DuplicateRedeliveryView,
  type InvoiceLineView,
  type MatchStatus,
  type ReconciliationView,
} from "@/lib/actions/reconciliation-actions";
import { useI18n } from "@/lib/i18n";

const KIND_KEYS: Record<DeliveryKind, string> = {
  delivery: "recon.kind.delivery",
  return: "recon.kind.return",
  redelivery: "recon.kind.redelivery",
};

const KIND_COLORS: Record<DeliveryKind, string> = {
  delivery: "bg-[#EFF6FF] text-[#1D4ED8]",
  return: "bg-[#FEF2F2] text-[#B91C1C]",
  redelivery: "bg-[#FFFBEB] text-[#B45309]",
};

const MATCH_KEYS: Record<MatchStatus, string> = {
  unmatched: "recon.match.unmatched",
  matched: "recon.match.matched",
  mismatch: "recon.match.mismatch",
};

const MATCH_COLORS: Record<MatchStatus, string> = {
  unmatched: "bg-[#F1F5F9] text-[#64748B]",
  matched: "bg-[#ECFDF5] text-[#047857]",
  mismatch: "bg-[#FEF2F2] text-[#B91C1C]",
};

interface LineForm {
  itemName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  amount: string;
}

function emptyLine(): LineForm {
  return { itemName: "", quantity: "", unit: "", unitPrice: "", amount: "" };
}

function todayText(): string {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function parseNum(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export default function ReconciliationClient({
  projectId,
  projectName,
  currency,
  initial,
}: {
  projectId: string;
  projectName: string;
  currency: string;
  initial: ReconciliationView | null;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const { showToast } = useToast();

  const [data, setData] = useState<ReconciliationView | null>(initial);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [linkLine, setLinkLine] = useState<DeliveryLineView | null>(null);

  const [kind, setKind] = useState<DeliveryKind>("delivery");
  const [merchantName, setMerchantName] = useState("");
  const [noteNo, setNoteNo] = useState("");
  const [noteDate, setNoteDate] = useState(todayText());
  const [noteAmount, setNoteAmount] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<LineForm[]>([emptyLine()]);

  async function reload() {
    const next = await getReconciliation(projectId);
    if (next) setData(next);
    return next;
  }

  function resetForm() {
    setKind("delivery");
    setMerchantName("");
    setNoteNo("");
    setNoteDate(todayText());
    setNoteAmount("");
    setNote("");
    setLines([emptyLine()]);
  }

  async function handleCreate() {
    if (busy) return;
    const valid = lines
      .filter((l) => l.itemName.trim())
      .map((l) => ({
        itemName: l.itemName.trim(),
        quantity: parseNum(l.quantity),
        unit: l.unit.trim() || null,
        unitPrice: parseNum(l.unitPrice),
        amount: parseNum(l.amount),
      }))
      .filter((l) => l.quantity !== null || l.amount !== null);
    if (valid.length === 0) {
      showToast(t("recon.needLine"), "error");
      return;
    }

    setBusy(true);
    const created = await createDeliveryNote(projectId, {
      kind,
      merchantName: merchantName.trim() || null,
      noteNo: noteNo.trim() || null,
      noteDate: noteDate || null,
      note: note.trim() || null,
      amount: noteAmount.trim() ? parseNum(noteAmount) : null,
      lines: valid,
    });
    setBusy(false);

    if (!created) {
      showToast(t("recon.saveFailed"), "error");
      return;
    }
    showToast(t("recon.saved").replace("{n}", String(created.matched)), "success");
    resetForm();
    setShowForm(false);
    await reload();
  }

  async function handleDelete(note: DeliveryNoteView) {
    if (busy) return;
    if (!window.confirm(t("recon.confirmDelete").replace("{name}", note.merchantName || note.noteNo || ""))) {
      return;
    }
    setBusy(true);
    const ok = await deleteDeliveryNote(note.id);
    setBusy(false);
    if (!ok) {
      showToast(t("recon.deleteFailed"), "error");
      return;
    }
    await reload();
  }

  async function handleRematch() {
    if (busy) return;
    setBusy(true);
    const matched = await rematchProject(projectId);
    setBusy(false);
    if (matched < 0) {
      showToast(t("recon.rematchFailed"), "error");
      return;
    }
    showToast(t("recon.rematched").replace("{n}", String(matched)), "success");
    await reload();
  }

  async function handleLink(line: DeliveryLineView, invoiceLine: InvoiceLineView) {
    setBusy(true);
    const ok = await linkDeliveryLine(line.id, invoiceLine.id);
    setBusy(false);
    if (!ok) {
      showToast(t("recon.linkFailed"), "error");
      return;
    }
    setLinkLine(null);
    showToast(t("recon.linked"), "success");
    await reload();
  }

  async function handleUnlink(line: DeliveryLineView) {
    if (busy) return;
    setBusy(true);
    const ok = await unlinkDeliveryLine(line.id);
    setBusy(false);
    if (!ok) {
      showToast(t("recon.linkFailed"), "error");
      return;
    }
    await reload();
  }

  const summary = data?.summary;
  const diffCount = summary
    ? summary.delivered_not_invoiced +
      summary.invoiced_not_delivered +
      summary.return_not_credited +
      summary.mismatches +
      summary.duplicate_redelivery
    : 0;

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-16 lg:pb-10">
      <PageHeader
        title={t("recon.pageTitle")}
        desktopTitle={t("recon.pageTitle")}
        desktopSubtitle={t("recon.pageSubtitle")}
        showBack
        onBack={() => router.push(`/project/${projectId}`)}
        rightAction={
          <button
            onClick={handleRematch}
            disabled={busy || !data}
            className="text-xs text-brand btn-press disabled:opacity-40"
          >
            {t("recon.rematch")}
          </button>
        }
      />

      <div className="space-y-4 px-4 pt-2 lg:px-10 lg:pt-6">
        <div className="rounded-md bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0F172A]">{projectName}</p>
              <p className="mt-1 text-xs text-[#64748B]">
                {t("recon.pageCounts")
                  .replace("{notes}", String(summary?.notes ?? 0))
                  .replace("{diff}", String(diffCount))}
              </p>
            </div>
            <button
              onClick={() => setShowForm((v) => !v)}
              className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white btn-press"
            >
              {showForm ? t("common.cancel") : t("recon.newNote")}
            </button>
          </div>

          {showForm && (
            <div className="mt-3 space-y-3 border-t border-[#F1F5F9] pt-3">
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Field label={t("recon.kind")}>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as DeliveryKind)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                  >
                    {(["delivery", "return", "redelivery"] as DeliveryKind[]).map((k) => (
                      <option key={k} value={k}>
                        {t(KIND_KEYS[k])}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("recon.merchant")}>
                  <input
                    value={merchantName}
                    onChange={(e) => setMerchantName(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                    placeholder={t("recon.merchantPlaceholder")}
                  />
                </Field>
                <Field label={t("recon.noteNo")}>
                  <input
                    value={noteNo}
                    onChange={(e) => setNoteNo(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                  />
                </Field>
                <Field label={t("recon.noteDate")}>
                  <input
                    type="date"
                    value={noteDate}
                    onChange={(e) => setNoteDate(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Field label={t("recon.amount")}>
                  <input
                    value={noteAmount}
                    onChange={(e) => setNoteAmount(e.target.value)}
                    inputMode="decimal"
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                    placeholder={t("recon.amountPlaceholder")}
                  />
                </Field>
                <Field label={t("recon.note")} className="col-span-2 lg:col-span-3">
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                  />
                </Field>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-[#475569]">{t("recon.lines")}</p>
                <div className="space-y-2">
                  {lines.map((line, i) => (
                    <div key={i} className="rounded-lg bg-[#F8FAFC] p-2">
                      <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-5">
                        <input
                          value={line.itemName}
                          onChange={(e) => updateLine(i, "itemName", e.target.value)}
                          className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none col-span-2 lg:col-span-2"
                          placeholder={t("recon.itemName")}
                        />
                        <input
                          value={line.quantity}
                          onChange={(e) => updateLine(i, "quantity", e.target.value)}
                          inputMode="decimal"
                          className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                          placeholder={t("recon.quantity")}
                        />
                        <input
                          value={line.unitPrice}
                          onChange={(e) => updateLine(i, "unitPrice", e.target.value)}
                          inputMode="decimal"
                          className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none"
                          placeholder={t("recon.unitPrice")}
                        />
                        <div className="flex gap-1.5">
                          <input
                            value={line.amount}
                            onChange={(e) => updateLine(i, "amount", e.target.value)}
                            inputMode="decimal"
                            className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none min-w-0"
                            placeholder={t("recon.lineAmount")}
                          />
                          <input
                            value={line.unit}
                            onChange={(e) => updateLine(i, "unit", e.target.value)}
                            className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none w-14 shrink-0"
                            placeholder={t("recon.unit")}
                          />
                        </div>
                      </div>
                      {lines.length > 1 && (
                        <button
                          onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                          className="mt-1 text-[11px] text-[#B91C1C]"
                        >
                          {t("recon.removeLine")}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <button
                    onClick={() => setLines((prev) => [...prev, emptyLine()])}
                    className="text-xs text-brand btn-press"
                  >
                    + {t("recon.addLine")}
                  </button>
                  <button
                    onClick={handleCreate}
                    disabled={busy}
                    className="rounded-lg bg-brand px-4 py-2 text-xs font-medium text-white btn-press disabled:opacity-40"
                  >
                    {busy ? t("recon.saving") : t("recon.save")}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#94A3B8]">
                  {t("recon.formHint")}
                </p>
              </div>
            </div>
          )}
        </div>

        {!data ? (
          <EmptyState title={t("recon.loadFail")} hint={t("recon.loadFailHint")} />
        ) : (
          <>
            <DiffSections
              data={data}
              currency={currency}
              onLink={setLinkLine}
              onUnlink={handleUnlink}
              t={t}
            />

            <section className="space-y-2">
              <h3 className="px-1 text-sm font-semibold text-[#0F172A]">{t("recon.notesTitle")}</h3>
              {data.notes.length === 0 ? (
                <EmptyState title={t("recon.emptyNotes")} hint={t("recon.emptyNotesHint")} />
              ) : (
                data.notes.map((n) => (
                  <NoteCard
                    key={n.id}
                    note={n}
                    currency={currency}
                    busy={busy}
                    onDelete={() => handleDelete(n)}
                    onLink={setLinkLine}
                    onUnlink={handleUnlink}
                    t={t}
                  />
                ))
              )}
            </section>
          </>
        )}
      </div>

      {linkLine && (
        <LinkPanel
          line={linkLine}
          currency={currency}
          onClose={() => setLinkLine(null)}
          onSelect={(candidate) => handleLink(linkLine, candidate)}
          t={t}
        />
      )}
    </div>
  );

  function updateLine(index: number, field: keyof LineForm, value: string) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, [field]: value } : l)));
  }
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[11px] text-[#64748B]">{label}</span>
      {children}
    </label>
  );
}

function NoteCard({
  note,
  currency,
  busy,
  onDelete,
  onLink,
  onUnlink,
  t,
}: {
  note: DeliveryNoteView;
  currency: string;
  busy: boolean;
  onDelete: () => void;
  onLink: (line: DeliveryLineView) => void;
  onUnlink: (line: DeliveryLineView) => void;
  t: (key: string) => string;
}) {
  return (
    <div className="rounded-md bg-white p-3 text-sm shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${KIND_COLORS[note.kind]}`}>
              {t(KIND_KEYS[note.kind])}
            </span>
            <span className="truncate text-sm font-medium text-[#0F172A]">
              {note.merchantName || t("recon.noMerchant")}
            </span>
            {note.noteNo && <span className="text-[11px] text-[#94A3B8]">#{note.noteNo}</span>}
          </div>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">
            {note.noteDate || "-"}
            {note.amount !== null ? ` · ${formatMoney(note.amount, currency)}` : ""}
            {note.note ? ` · ${note.note}` : ""}
          </p>
        </div>
        <button
          onClick={onDelete}
          disabled={busy}
          className="shrink-0 text-[11px] text-[#B91C1C] btn-press disabled:opacity-40"
        >
          {t("common.delete")}
        </button>
      </div>

      <ul className="mt-2 space-y-1.5">
        {note.lines.map((line) => (
          <li key={line.id}>
            <LineRow line={line} currency={currency} onLink={onLink} onUnlink={onUnlink} t={t} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 单据行：左侧商品与数量，右侧匹配状态与发票信息 */
function LineRow({
  line,
  currency,
  onLink,
  onUnlink,
  t,
}: {
  line: DeliveryLineView;
  currency: string;
  onLink: (line: DeliveryLineView) => void;
  onUnlink: (line: DeliveryLineView) => void;
  t: (key: string) => string;
}) {
  return (
    <div className="rounded-lg bg-[#F8FAFC] px-2 py-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs text-[#0F172A]">{line.itemName}</p>
          <p className="text-[11px] text-[#94A3B8]">
            {line.quantity !== null ? `${line.quantity}${line.unit ? ` ${line.unit}` : ""}` : "-"}
            {line.amount !== null ? ` · ${formatMoney(line.amount, currency)}` : ""}
          </p>
        </div>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${MATCH_COLORS[line.matchStatus]}`}>
          {t(MATCH_KEYS[line.matchStatus])}
        </span>
      </div>

      {line.invoiceLineId ? (
        <div className="mt-1 flex items-end justify-between gap-2 border-t border-[#E2E8F0] pt-1">
          <p className="min-w-0 text-[11px] text-[#475569]">
            <span className="truncate">{line.invoiceItemName || "-"}</span>
            <span className="text-[#94A3B8]">
              {` · ${line.invoiceQuantity ?? "-"}`}
              {line.invoiceDate ? ` · ${line.invoiceDate}` : ""}
              {line.invoiceMerchantName ? ` · ${line.invoiceMerchantName}` : ""}
            </span>
          </p>
          <button
            onClick={() => onUnlink(line)}
            className="shrink-0 text-[11px] text-[#B45309] btn-press"
          >
            {t("recon.unlink")}
          </button>
        </div>
      ) : (
        <div className="mt-1 flex justify-end border-t border-[#E2E8F0] pt-1">
          <button onClick={() => onLink(line)} className="text-[11px] text-brand btn-press">
            {t("recon.link")} →
          </button>
        </div>
      )}
    </div>
  );
}

function DiffSections({
  data,
  currency,
  onLink,
  onUnlink,
  t,
}: {
  data: ReconciliationView;
  currency: string;
  onLink: (line: DeliveryLineView) => void;
  onUnlink: (line: DeliveryLineView) => void;
  t: (key: string) => string;
}) {
  const sections = [
    {
      key: "delivered",
      title: t("recon.deliveredTitle"),
      hint: t("recon.deliveredHint"),
      lines: data.deliveredNotInvoiced,
    },
    {
      key: "return",
      title: t("recon.returnTitle"),
      hint: t("recon.returnHint"),
      lines: data.returnNotCredited,
    },
    {
      key: "mismatch",
      title: t("recon.mismatchTitle"),
      hint: t("recon.mismatchHint"),
      lines: data.mismatches,
    },
  ].filter((s) => s.lines.length > 0);

  return (
    <section className="space-y-2">
      <h3 className="px-1 text-sm font-semibold text-[#0F172A]">{t("recon.diffTitle")}</h3>

      {sections.length === 0 &&
        data.invoicedNotDelivered.length === 0 &&
        data.duplicateRedelivery.length === 0 && (
          <EmptyState title={t("recon.diffEmpty")} hint={t("recon.diffEmptyHint")} />
        )}

      {sections.map((s) => (
        <div key={s.key} className="rounded-md bg-white p-3 shadow-card">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs font-medium text-[#B91C1C]">{s.title}</p>
            <span className="text-[11px] text-[#94A3B8]">{s.lines.length}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{s.hint}</p>
          <ul className="mt-2 space-y-1.5">
            {s.lines.map((line) => (
              <li key={line.id}>
                <LineRow line={line} currency={currency} onLink={onLink} onUnlink={onUnlink} t={t} />
              </li>
            ))}
          </ul>
        </div>
      ))}

      {data.invoicedNotDelivered.length > 0 && (
        <div className="rounded-md bg-white p-3 shadow-card">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs font-medium text-[#B45309]">{t("recon.invoicedTitle")}</p>
            <span className="text-[11px] text-[#94A3B8]">{data.invoicedNotDelivered.length}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{t("recon.invoicedHint")}</p>
          <ul className="mt-2 space-y-1.5">
            {data.invoicedNotDelivered.map((line) => (
              <li key={line.id} className="rounded-lg bg-[#F8FAFC] px-2 py-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-xs text-[#0F172A]">
                    {line.itemName || "-"}
                  </p>
                  <span className="shrink-0 text-xs text-[#0F172A]">
                    {line.amount === null ? "-" : formatMoney(line.amount, currency)}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  {line.merchantName || t("recon.noMerchant")}
                  {line.invoiceDate ? ` · ${line.invoiceDate}` : ""}
                  {line.quantity !== null ? ` · ${line.quantity}${line.unit ? ` ${line.unit}` : ""}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.duplicateRedelivery.length > 0 && (
        <div className="rounded-md bg-white p-3 shadow-card">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs font-medium text-[#B91C1C]">{t("recon.duplicateTitle")}</p>
            <span className="text-[11px] text-[#94A3B8]">{data.duplicateRedelivery.length}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{t("recon.duplicateHint")}</p>
          <ul className="mt-2 space-y-1.5">
            {data.duplicateRedelivery.map((d) => (
              <DuplicateRow key={d.invoiceLineId} data={d} currency={currency} t={t} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function DuplicateRow({
  data,
  currency,
  t,
}: {
  data: DuplicateRedeliveryView;
  currency: string;
  t: (key: string) => string;
}) {
  return (
    <li className="rounded-lg bg-[#FEF2F2] px-2 py-1.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-xs text-[#0F172A]">{data.itemName || "-"}</p>
        <span className="shrink-0 text-xs text-[#B91C1C]">
          {t("recon.duplicateLinked").replace("{n}", String(data.lineIds.length))}
        </span>
      </div>
      <p className="text-[11px] text-[#94A3B8]">
        {data.merchantName || t("recon.noMerchant")}
        {data.invoiceDate ? ` · ${data.invoiceDate}` : ""}
        {data.quantity !== null ? ` · ${data.quantity}` : ""}
        {" · "}
        {data.noteKinds.map((k) => t(KIND_KEYS[k])).join(" / ")}
      </p>
    </li>
  );
}

/** 手工关联面板：按商品名/供应商搜索发票行，选中即关联 */
function LinkPanel({
  line,
  currency,
  onClose,
  onSelect,
  t,
}: {
  line: DeliveryLineView;
  currency: string;
  onClose: () => void;
  onSelect: (candidate: InvoiceLineView) => void;
  t: (key: string) => string;
}) {
  const [keyword, setKeyword] = useState("");
  const [items, setItems] = useState<InvoiceLineView[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const res = await getDeliveryLineCandidates(line.id, keyword);
      if (cancelled) return;
      setItems(res);
      setLoading(false);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [line.id, keyword]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 lg:items-center lg:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-t-2xl bg-white p-4 lg:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#0F172A]">{t("recon.linkTitle")}</p>
            <p className="mt-0.5 truncate text-xs text-[#64748B]">
              {line.itemName}
              {line.quantity !== null ? ` · ${line.quantity}` : ""}
              {line.noteNo ? ` · #${line.noteNo}` : ""}
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 text-xs text-[#64748B]">
            {t("common.cancel")}
          </button>
        </div>

        <input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-brand focus:outline-none mt-3"
          placeholder={t("recon.searchPlaceholder")}
          autoFocus
        />

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
          {loading && items === null ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">{t("common.loading")}</p>
          ) : !items || items.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">{t("recon.candidateEmpty")}</p>
          ) : (
            <ul className="divide-y divide-[#F1F5F9]">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => onSelect(item)}
                    className="flex w-full items-start justify-between gap-3 py-2 text-left hover:bg-[#F8FAFC]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs text-[#0F172A]">
                        {item.itemName || "-"}
                      </span>
                      <span className="block text-[11px] text-[#94A3B8]">
                        {item.merchantName || t("recon.noMerchant")}
                        {item.invoiceDate ? ` · ${item.invoiceDate}` : ""}
                        {item.quantity !== null
                          ? ` · ${item.quantity}${item.unit ? ` ${item.unit}` : ""}`
                          : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-[#475569]">
                      {item.amount === null ? "-" : formatMoney(item.amount, currency)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="rounded-md bg-white p-6 text-center shadow-card">
      <p className="text-sm font-medium text-[#0F172A]">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{hint}</p>
    </div>
  );
}
