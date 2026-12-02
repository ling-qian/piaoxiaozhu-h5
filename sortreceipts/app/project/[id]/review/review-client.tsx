"use client";

/**
 * 低置信度复核队列。
 *
 * 一张票可能同时命中多个原因，所以逐条列出原因标签而不是按原因分栏：
 * 分栏会让同一条记录出现多次，批量确认时容易漏。
 * 「已确认」和「不再提示」都只是把记录移出队列，不改金额、不删记录。
 */

import { useRouter } from "next/navigation";
import { useState } from "react";

import PageHeader from "@/components/page-header";
import { useToast } from "@/components/toast";
import { formatMoney } from "@/lib/currency";
import { releaseDuplicate } from "@/lib/actions/record-actions";
import {
  bulkReview,
  type ReviewQueueItemView,
  type ReviewQueueView,
  type ReviewReason,
} from "@/lib/actions/review-actions";
import { useI18n } from "@/lib/i18n";

const REASON_KEYS: Record<ReviewReason, string> = {
  low_confidence: "review.reason.low_confidence",
  missing_amount: "review.reason.missing_amount",
  missing_merchant: "review.reason.missing_merchant",
  missing_date: "review.reason.missing_date",
  non_invoice: "review.reason.non_invoice",
  suspected_duplicate: "review.reason.suspected_duplicate",
  unmatched_red: "review.reason.unmatched_red",
};

export default function ReviewClient({
  projectId,
  projectName,
  currency,
  queue,
}: {
  projectId: string;
  projectName: string;
  currency: string;
  queue: ReviewQueueView | null;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const { showToast } = useToast();

  const [items, setItems] = useState<ReviewQueueItemView[]>(queue?.items ?? []);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [releasingId, setReleasingId] = useState<string | null>(null);

  const total = queue ? queue.total : 0;
  const allSelected = items.length > 0 && selected.size === items.length;

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)));
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * 快捷放行「不是重复」。
   *
   * 只去掉重复这一个原因；如果还缺金额/日期，记录应继续留在队列里，
   * 所以不能像批量确认那样整条移走。
   */
  async function handleRelease(item: ReviewQueueItemView) {
    if (releasingId) return;
    setReleasingId(item.id);
    const ok = await releaseDuplicate(item.id, projectId);
    setReleasingId(null);
    if (!ok) {
      showToast(t("duplicate.releaseFailed"), "error");
      return;
    }

    setItems((prev) =>
      prev.flatMap((row) => {
        if (row.id !== item.id) return [row];
        const reasons = row.reasons.filter((r) => r !== "suspected_duplicate");
        return reasons.length === 0 ? [] : [{ ...row, reasons }];
      })
    );
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    showToast(t("duplicate.released"), "success");
    router.refresh();
  }

  async function handleBulk(action: "confirm" | "ignore") {
    if (busy || selected.size === 0) return;
    setBusy(true);
    const changed = await bulkReview(projectId, Array.from(selected), action);
    setBusy(false);
    if (changed < 0) {
      showToast(t("review.failed"), "error");
      return;
    }

    const handled = new Set(selected);
    setItems((prev) => prev.filter((i) => !handled.has(i.id)));
    setSelected(new Set());
    showToast(
      t(changed === 1 ? "review.doneOne" : "review.done").replace("{n}", String(changed)),
      "success"
    );
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-16 lg:pb-10">
      <PageHeader
        title={t("review.pageTitle")}
        desktopTitle={t("review.pageTitle")}
        desktopSubtitle={t("review.pageSubtitle")}
        showBack
        onBack={() => router.push(`/project/${projectId}`)}
      />

      <div className="space-y-4 px-4 pt-2 lg:px-10 lg:pt-6">
        <div className="rounded-md bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0F172A]">{projectName}</p>
              <p className="mt-1 text-xs text-[#64748B]">
                {t("review.remaining").replace("{n}", String(items.length))}
                {total > items.length
                  ? ` · ${t("review.truncated").replace("{n}", String(total))}`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                onClick={() => handleBulk("confirm")}
                disabled={busy || selected.size === 0}
                className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white btn-press disabled:opacity-40"
              >
                {t("review.confirm")}
              </button>
              <button
                onClick={() => handleBulk("ignore")}
                disabled={busy || selected.size === 0}
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] btn-press disabled:opacity-40"
              >
                {t("review.ignore")}
              </button>
            </div>
          </div>

          {items.length > 0 && (
            <div className="mt-3 flex items-center justify-between border-t border-[#F1F5F9] pt-3">
              <button onClick={toggleAll} className="text-xs text-brand btn-press">
                {allSelected ? t("review.unselectAll") : t("review.selectAll")}
              </button>
              <span className="text-xs text-[#94A3B8]">
                {t("review.selected").replace("{n}", String(selected.size))}
              </span>
            </div>
          )}
        </div>

        {!queue ? (
          <EmptyState title={t("review.loadFail")} hint={t("review.loadFailHint")} />
        ) : items.length === 0 ? (
          <EmptyState title={t("review.empty")} hint={t("review.emptyHint")} />
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <ReviewRow
                key={item.id}
                item={item}
                projectId={projectId}
                currency={currency}
                checked={selected.has(item.id)}
                onToggle={() => toggleOne(item.id)}
                onRelease={() => handleRelease(item)}
                releasing={releasingId === item.id}
                t={t}
              />
            ))}
          </ul>
        )}

        <p className="px-1 text-[11px] leading-relaxed text-[#94A3B8]">{t("review.footnote")}</p>
      </div>
    </div>
  );
}

function ReviewRow({
  item,
  projectId,
  currency,
  checked,
  onToggle,
  onRelease,
  releasing,
  t,
}: {
  item: ReviewQueueItemView;
  projectId: string;
  currency: string;
  checked: boolean;
  onToggle: () => void;
  onRelease: () => void;
  releasing: boolean;
  t: (key: string) => string;
}) {
  const router = useRouter();

  return (
    <li className="rounded-md bg-white p-3 shadow-card">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={item.merchantName || t("review.noMerchant")}
          className="mt-1 h-4 w-4 shrink-0 accent-brand"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-sm font-medium text-[#0F172A]">
              {item.merchantName || t("review.noMerchant")}
            </p>
            <span className="shrink-0 text-sm font-medium text-[#0F172A]">
              {item.amount === null ? "-" : formatMoney(item.amount, currency)}
            </span>
          </div>

          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {item.invoiceDate || t("review.noDate")}
            {item.confidence !== null
              ? ` · ${t("review.confidence")} ${Math.round(item.confidence * 100)}%`
              : ""}
          </p>

          <div className="mt-1.5 flex flex-wrap gap-1">
            {item.reasons.map((reason) => (
              <span
                key={reason}
                className="rounded bg-[#FFFBEB] px-1.5 py-0.5 text-[10px] text-[#B45309]"
              >
                {t(REASON_KEYS[reason] ?? "review.reason.low_confidence")}
              </span>
            ))}
          </div>

          {item.duplicateProjectName && (
            <p className="mt-1 text-[11px] text-[#B91C1C]">
              {t("review.duplicateHint").replace("{name}", item.duplicateProjectName)}
            </p>
          )}

          <div className="mt-2 flex items-center justify-end gap-3">
            {item.reasons.includes("suspected_duplicate") && (
              <button
                onClick={onRelease}
                disabled={releasing}
                className="text-xs text-[#B45309] btn-press disabled:opacity-50"
              >
                {t("review.release")}
              </button>
            )}
            <button
              onClick={() => router.push(`/result?recordId=${item.id}&project=${projectId}`)}
              className="text-xs text-brand btn-press"
            >
              {t("review.edit")} →
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="rounded-md bg-white p-8 text-center shadow-card">
      <p className="text-sm font-medium text-[#0F172A]">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{hint}</p>
    </div>
  );
}
