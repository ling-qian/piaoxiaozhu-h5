"use client";

import Link from "next/link";

import type { PriceRadar } from "@/lib/actions/price-actions";
import { formatMoney } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";
import { changeTone, formatChangePct } from "@/lib/price";

/**
 * 涨价雷达卡片。
 *
 * 项目页只放前三条，完整列表在价格历史子页；入口一直在，
 * 即使还没有数据——用户得先知道有这个功能，才会去导入第二期账单。
 */
export default function PriceRadarCard({
  projectId,
  radar,
  limit = 3,
  showLink = false,
  className = "",
}: {
  projectId?: string;
  radar: PriceRadar | null;
  limit?: number;
  showLink?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const items = radar?.items.slice(0, limit) ?? [];
  const currency = radar?.currency;
  const days = radar?.days ?? 30;

  const basisNote =
    radar?.basis === "unit_price"
      ? t("price.basisUnit")
      : radar?.basis === "mixed"
        ? t("price.basisMixed")
        : t("price.basis");

  return (
    <div className={`bg-white rounded-md p-4 shadow-card ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("price.radar")}</h3>
          <p className="text-[11px] text-[#94A3B8] mt-0.5">
            {t("price.radarWindow").replace("{n}", String(days))} · {t("price.radarHint")}
          </p>
        </div>
        {showLink && projectId && (
          <Link
            href={`/project/${projectId}/price-history`}
            className="text-xs text-brand shrink-0 btn-press"
          >
            {t("price.open")} →
          </Link>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-[#64748B] mt-2 leading-relaxed">{t("price.radarEmpty")}</p>
      ) : (
        <>
          <ul className="mt-2.5 space-y-2.5">
            {items.map((item) => (
              <li key={item.key} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-[#0F172A] truncate">{item.item_name}</p>
                  <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
                    {item.merchant_name} · {item.latest.date}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-medium text-[#0F172A]">
                    {formatMoney(item.latest.price, currency)}
                    {item.unit && (
                      <span className="ml-1 text-[11px] font-normal text-[#94A3B8]">
                        {t("price.perUnit").replace("{unit}", item.unit)}
                      </span>
                    )}
                  </p>
                  <p className={`text-xs ${toneClass(changeTone(item.change_pct))}`}>
                    {formatChangePct(item.change_pct)}
                    <span className="ml-1 text-[#94A3B8]">
                      {t("price.previous")} {formatMoney(item.previous.price, currency)}
                    </span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[#94A3B8] mt-3 leading-relaxed">
            {basisNote}
            {radar && radar.scanned > 0
              ? ` · ${t("price.radarScanned").replace("{n}", String(radar.scanned))}`
              : ""}
          </p>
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
