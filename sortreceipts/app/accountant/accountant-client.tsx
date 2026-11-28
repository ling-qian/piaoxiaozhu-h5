"use client";

/**
 * 会计工作台。
 *
 * 会计一个月只来一次，所以这一页的目标只有一个：让他一次看完所有客户，
 * 然后各自导出一份 QBO 文件。月份切换只影响「本月笔数与支出」这一行，
 * 客户列表始终是全部客户——会计要的是「这个月谁有账」，不是「这个月才有谁」。
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import PageHeader from "@/components/page-header";
import { useToast } from "@/components/toast";
import { formatMoney } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";
import {
  claimPartner,
  getClientCsv,
  getClientQbCsv,
  getClients,
  type AccountantClient,
  type ClientsViewModel,
} from "@/lib/actions/accountant-actions";

/** 默认当前月；会计通常在月初回看上个月的账，月份可自行切换 */
function thisMonth(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 7);
}

export default function AccountantWorkbench() {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [month, setMonth] = useState(thisMonth);
  const [view, setView] = useState<ClientsViewModel | null>(null);
  const [needBind, setNeedBind] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const [code, setCode] = useState("");
  const [bindBusy, setBindBusy] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async (target: string) => {
    setLoading(true);
    const result = await getClients(target);
    if (result.ok) {
      setView(result.view);
      setNeedBind(false);
      setError("");
    } else {
      setNeedBind(result.needBind);
      setError(result.error);
      if (!result.needBind) setView(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(month);
  }, [load, month]);

  async function handleClaim(e: React.FormEvent) {
    e.preventDefault();
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;

    setBindBusy(true);
    const result = await claimPartner(normalized);
    setBindBusy(false);

    if (!result.ok) {
      showToast(result.error || t("acct.bindFailed"), "error");
      return;
    }
    showToast(`${t("acct.bound")} · ${result.data.name}`, "success");
    setCode("");
    await load(month);
  }

  async function download(client: AccountantClient, projectId: string, kind: "csv" | "qb" | "qbFull") {
    const key = `${projectId}-${kind}`;
    setBusyKey(key);
    const result =
      kind === "csv"
        ? await getClientCsv(client.user_id, month, projectId)
        : await getClientQbCsv(client.user_id, month, projectId, kind === "qbFull");
    setBusyKey(null);

    if (!result.ok) {
      showToast(result.error || t("acct.downloadFailed"), "error");
      return;
    }

    const blob = new Blob([result.data], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = kind === "csv" ? `pack-${month}.csv` : `quickbooks-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      <PageHeader
        title={t("acct.title")}
        desktopTitle={t("acct.title")}
        desktopSubtitle={t("acct.subtitle")}
      />

      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pt-4 lg:px-10">
        {needBind ? (
          <form onSubmit={handleClaim} className="rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-base font-semibold text-[#0F172A]">{t("acct.bindTitle")}</p>
            <p className="mt-1 text-xs text-[#64748B]">{t("acct.bindHint")}</p>
            <div className="mt-3 flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder={t("acct.bindCode")}
                maxLength={12}
                className="flex-1 rounded-lg bg-[#F8FAFC] px-3 py-2 text-sm uppercase outline-none"
              />
              <button
                type="submit"
                disabled={bindBusy || !code.trim()}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {bindBusy ? "…" : t("acct.bind")}
              </button>
            </div>
            {error && <p className="mt-2 text-xs text-[#DC2626]">{error}</p>}
            <p className="mt-3 text-[11px] text-[#94A3B8]">{t("acct.clientNoPack")}</p>
          </form>
        ) : (
          <>
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#0F172A]">
                    {view?.partner.name ?? ""}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#64748B]">
                    {view ? `${view.clients.length} ${t("acct.clients")}` : ""}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#64748B]">
                  {t("acct.month")}
                  <input
                    type="month"
                    value={month}
                    onChange={(e) => e.target.value && setMonth(e.target.value)}
                    className="rounded-lg bg-[#F8FAFC] px-2 py-1.5 text-sm text-[#0F172A] outline-none"
                  />
                </label>
              </div>
              <p className="mt-2 text-[11px] text-[#94A3B8]">{t("acct.clientNoPack")}</p>
            </div>

            {error && <p className="text-xs text-[#DC2626]">{error}</p>}

            {loading && <p className="text-center text-xs text-[#94A3B8]">…</p>}

            {!loading && view && view.clients.length === 0 && (
              <div className="rounded-2xl bg-white p-6 text-center shadow-sm">
                <p className="text-sm font-medium text-[#0F172A]">{t("acct.noClients")}</p>
                <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{t("acct.empty")}</p>
              </div>
            )}

            {!loading &&
              view?.clients.map((client) => (
                <div key={client.user_id} className="rounded-2xl bg-white p-4 shadow-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-[#0F172A]">{client.name}</p>
                    <p className="text-[11px] text-[#94A3B8]">
                      {t("acct.joined")} {client.joined_at.slice(0, 10)}
                    </p>
                  </div>
                  <p className="text-[11px] text-[#64748B]">{client.email || "—"}</p>

                  {client.projects.length === 0 && (
                    <p className="mt-3 text-xs text-[#94A3B8]">{t("acct.noData")}</p>
                  )}

                  {client.projects.map((project) => (
                    <div key={project.id} className="mt-3 rounded-xl bg-[#F8FAFC] p-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-medium text-[#0F172A]">{project.name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {project.latest_month
                            ? `${t("acct.lastMonth")} ${project.latest_month}`
                            : t("acct.noData")}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">
                        {`${project.record_count} ${t("acct.records")} · ${formatMoney(
                          project.expense_total,
                          project.currency
                        )}`}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Link
                          href={`/accountant/client/${client.user_id}?project=${project.id}&month=${
                            project.latest_month ?? month
                          }`}
                          className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-brand"
                        >
                          {t("acct.viewPack")}
                        </Link>
                        <button
                          onClick={() => download(client, project.id, "csv")}
                          disabled={busyKey === `${project.id}-csv`}
                          className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-[#475569] disabled:opacity-50"
                        >
                          {t("acct.downloadCsv")}
                        </button>
                        <button
                          onClick={() => download(client, project.id, "qb")}
                          disabled={busyKey === `${project.id}-qb`}
                          className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-[#475569] disabled:opacity-50"
                        >
                          {t("acct.downloadQb")}
                        </button>
                      </div>
                      <button
                        onClick={() => download(client, project.id, "qbFull")}
                        disabled={busyKey === `${project.id}-qbFull`}
                        className="mt-1 text-[11px] text-[#94A3B8] underline-offset-2 hover:underline"
                      >
                        {t("acct.downloadQbFull")}
                      </button>
                    </div>
                  ))}
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  );
}
