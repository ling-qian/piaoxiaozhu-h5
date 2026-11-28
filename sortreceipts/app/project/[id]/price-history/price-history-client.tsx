"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import PageHeader from "@/components/page-header";
import PriceRadarCard from "@/components/price-radar-card";
import PriceTrendChart from "@/components/price-trend-chart";
import { getPriceHistory, type PriceHistory, type PriceRadar } from "@/lib/actions/price-actions";
import { formatMoney } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";
import { changeTone, formatChangePct } from "@/lib/price";

const MONTH_OPTIONS = [6, 12, 24];

/**
 * 供应商价格历史子页。
 *
 * 两件交互：切供应商、切时间窗。切换都回后端重算，
 * 前端不拿当前列表自己过滤——归一化规则只有后端一处实现。
 */
export default function PriceHistoryClient({
  projectId,
  projectName,
  history,
  radar,
}: {
  projectId: string;
  projectName: string;
  history: PriceHistory | null;
  radar: PriceRadar | null;
}) {
  const router = useRouter();
  const { t } = useI18n();

  const [data, setData] = useState(history);
  const [months, setMonths] = useState(6);
  const [merchant, setMerchant] = useState("");
  const [selectedKey, setSelectedKey] = useState(history?.items[0]?.key ?? "");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  // 供应商下拉来自「未筛选」的首次结果，切窗口后不跟着收缩
  const merchantOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const item of history?.items ?? []) names.set(item.merchant_name, item.merchant_name);
    return [...names.values()];
  }, [history]);

  const items = data?.items ?? [];
  const selected = items.find((i) => i.key === selectedKey) ?? items[0] ?? null;

  async function refresh(nextMonths: number, nextMerchant: string) {
    setLoading(true);
    setFailed(false);
    try {
      const next = await getPriceHistory(projectId, nextMonths, nextMerchant || undefined);
      setData(next);
      setSelectedKey(next.items[0]?.key ?? "");
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t("price.title")}
        desktopTitle={t("price.title")}
        desktopSubtitle={t("price.subtitle")}
        showBack
        onBack={() => router.push(`/project/${projectId}`)}
      />

      <div className="px-4 pt-1 pb-10 space-y-4 lg:px-10 lg:pt-6 lg:pb-16 lg:max-w-4xl">
        <PriceRadarCard projectId={projectId} radar={radar} limit={5} />

        <div className="bg-white rounded-md p-4 shadow-card">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="min-w-0">
              <p className="text-sm text-[#0F172A] truncate">{projectName}</p>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {selected?.basis === "unit_price"
                  ? t("price.basisUnit")
                  : data?.basis === "mixed"
                    ? t("price.basisMixed")
                    : t("price.basis")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="block text-xs text-[#64748B] mb-1">{t("price.merchant")}</span>
              <select
                value={merchant}
                disabled={loading}
                onChange={(e) => {
                  const next = e.target.value;
                  setMerchant(next);
                  refresh(months, next);
                }}
                className="w-full border border-[#E2E8F0] rounded-lg px-2.5 py-2 text-sm bg-white focus:border-brand focus:outline-none"
              >
                <option value="">{t("price.allMerchants")}</option>
                {merchantOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-xs text-[#64748B] mb-1">{t("price.window")}</span>
              <select
                value={months}
                disabled={loading}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setMonths(next);
                  refresh(next, merchant);
                }}
                className="w-full border border-[#E2E8F0] rounded-lg px-2.5 py-2 text-sm bg-white focus:border-brand focus:outline-none"
              >
                {MONTH_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n} {t("price.unitMonths")}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {failed && (
          <p className="text-xs text-[#DC2626] px-1">{t("price.loadFail")}</p>
        )}

        {selected ? (
          <PriceTrendChart item={selected} currency={data?.currency ?? "USD"} />
        ) : (
          <div className="bg-white rounded-md p-4 shadow-card">
            <p className="text-xs text-[#64748B] leading-relaxed">{t("price.empty")}</p>
          </div>
        )}

        {items.length > 0 && (
          <div className="bg-white rounded-md shadow-card overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#F1F5F9]">
              <h3 className="text-sm font-semibold text-[#0F172A]">{t("price.items")}</h3>
              <span className="text-xs text-[#94A3B8]">{items.length}</span>
            </div>
            <ul>
              {items.map((item) => {
                const active = item.key === selected?.key;
                return (
                  <li key={item.key}>
                    <button
                      onClick={() => setSelectedKey(item.key)}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                        active ? "bg-[#F8FAFC]" : "hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm text-[#0F172A] truncate">{item.item_name}</p>
                        <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
                          {item.merchant_name} · {item.occurrences} {t("price.times")}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-medium text-[#0F172A]">
                          {(() => {
                            const price =
                              item.basis === "unit_price"
                                ? item.latest?.unit_price
                                : item.latest?.avg;
                            if (price === null || price === undefined) return "—";
                            return (
                              <>
                                {formatMoney(price, data?.currency ?? "USD")}
                                {item.basis === "unit_price" && item.unit && (
                                  <span className="ml-1 text-[11px] font-normal text-[#94A3B8]">
                                    {t("price.perUnit").replace("{unit}", item.unit)}
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </p>
                        <p className={`text-xs ${toneClass(changeTone(item.change_pct))}`}>
                          {formatChangePct(item.change_pct)}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <p className="text-[11px] text-[#94A3B8] px-1 leading-relaxed">
          {data?.basis === "unit_price"
            ? t("price.noteUnit")
            : data?.basis === "mixed"
              ? t("price.noteMixed")
              : t("price.note")}
        </p>
      </div>
    </>
  );
}

function toneClass(tone: ReturnType<typeof changeTone>): string {
  if (tone === "up") return "text-[#DC2626]";
  if (tone === "down") return "text-[#059669]";
  return "text-[#94A3B8]";
}
