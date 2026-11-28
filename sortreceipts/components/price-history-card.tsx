"use client";

import Link from "next/link";

import type { PriceHistory } from "@/lib/actions/price-actions";
import { formatMoney } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";
import { changeTone, formatChangePct } from "@/lib/price";

/**
 * 项目页的「供应商价格」卡片。
 *
 * 只放涨幅最大的三条，完整列表在子页。入口要一直在，
 * 即使还没有数据——用户得先知道有这个功能，才会去导入供应商账单。
 */
export default function PriceHistoryCard({
  projectId,
  history,
}: {
  projectId: string;
  history: PriceHistory | null;
}) {
  const { t } = useI18n();
  const items = history?.items.slice(0, 3) ?? [];

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-[#0F172A]">{t("price.title")}</h3>
        <Link
          href={`/project/${projectId}/price-history`}
          className="text-xs text-brand shrink-0 btn-press"
        >
          {t("price.open")} →
        </Link>
      </div>

      {!history || items.length === 0 ? (
        <p className="text-xs text-[#64748B] mt-2 leading-relaxed">{t("price.empty")}</p>
      ) : (
        <>
          <ul className="mt-2.5 space-y-2.5">
            {items.map((item) => (
              <li key={item.key} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-[#0F172A] truncate">{item.item_name}</p>
                  <p className="text-xs text-[#94A3B8] mt-0.5 truncate">{item.merchant_name}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-medium text-[#0F172A]">
                    {item.latest?.avg === null || item.latest?.avg === undefined
                      ? "—"
                      : formatMoney(item.latest.avg, history.currency)}
                  </p>
                  <p className={`text-xs ${toneClass(changeTone(item.change_pct))}`}>
                    {formatChangePct(item.change_pct)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[#94A3B8] mt-3 leading-relaxed">{t("price.basis")}</p>
        </>
      )}
    </div>
  );
}

function toneClass(tone: ReturnType<typeof changeTone>): string {
  if (tone === "up") return "text-[#DC2626]";
  if (tone === "down") return "text-[#059669]";
  return "text-[#94A3B8]";
}
