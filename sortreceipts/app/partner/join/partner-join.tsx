"use client";

/**
 * 认领邀请码。
 *
 * 进页面就自动认领，不让会计再点一次「确认绑定」——他从后台拿到链接，
 * 点开就该直接进工作台。失败时（码过期、被别的账号占了、邮箱不符）
 * 才把输入框露出来，让他手动换一个码或联系管理员。
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import PageHeader from "@/components/page-header";
import { useToast } from "@/components/toast";
import { useI18n } from "@/lib/i18n";
import { claimPartner } from "@/lib/actions/accountant-actions";

type Phase = "working" | "error";

export default function PartnerJoin({ code }: { code: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const { showToast } = useToast();

  const [phase, setPhase] = useState<Phase>("working");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(code);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  async function claim(target: string) {
    const normalized = target.trim().toUpperCase();
    if (!normalized) return;

    setBusy(true);
    const result = await claimPartner(normalized);
    setBusy(false);

    if (!result.ok) {
      setPhase("error");
      setMessage(result.error || t("acct.bindFailed"));
      return;
    }

    showToast(`${t("acct.bound")} · ${result.data.name}`, "success");
    router.replace("/accountant");
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!code) {
      setPhase("error");
      setMessage(t("acct.bindHint"));
      return;
    }
    void claim(code);
    // 只跑一次：code 来自服务端渲染的地址，不会在页面内变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      <PageHeader
        title={t("acct.bindTitle")}
        desktopTitle={t("acct.bindTitle")}
        desktopSubtitle={t("acct.bindHint")}
      />
      <div className="mx-auto max-w-md px-4 pt-6">
        {phase === "working" ? (
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm">
            <p className="text-sm text-[#475569]">{t("acct.bind")}…</p>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void claim(manual);
            }}
            className="rounded-2xl bg-white p-5 shadow-sm"
          >
            <p className="text-sm font-semibold text-[#0F172A]">{t("acct.bindTitle")}</p>
            <p className="mt-1 text-xs text-[#DC2626]">{message}</p>
            <div className="mt-3 flex gap-2">
              <input
                value={manual}
                onChange={(e) => setManual(e.target.value.toUpperCase())}
                placeholder={t("acct.bindCode")}
                maxLength={12}
                className="flex-1 rounded-lg bg-[#F8FAFC] px-3 py-2 text-sm uppercase outline-none"
              />
              <button
                type="submit"
                disabled={busy || !manual.trim()}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? "…" : t("acct.bind")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
