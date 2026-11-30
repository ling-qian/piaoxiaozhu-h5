"use client";

/**
 * 免费比价页。
 *
 * 两件事必须成立，否则这个钩子没有意义：
 *   1. 未登录的人能直接看到上传框并完成对比；
 *   2. 识别两张账单要几十秒，等待期间不能让用户以为页面坏了。
 *
 * 页面不依赖 `useI18n`：它只有中英文两条 URL，语言由路由文件显式传入，
 * 和指南页同一套做法。爬虫和分享链接都能稳定拿到对应语言的 HTML。
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Loader2,
  ScanLine,
  Share2,
  Sparkles,
  Upload,
} from "lucide-react";

import Turnstile from "@/components/turnstile";
import { currencySymbolOf, formatMoney } from "@/lib/currency";

import {
  COPY,
  fill,
  type PriceCheckItem,
  type PriceCheckResponse,
  type ToolCopy,
  type ToolLocale,
} from "./content";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** 与 Worker 侧的 secret 无直接关系：没配站点 key 时后端也会跳过校验 */
const TURNSTILE_ENABLED = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
const CLIENT_TIMEOUT_MS = 120_000;

/** 带来源标记，注册后能看出这次转化来自免费比价工具 */
const REGISTER_HREF = "/auth/register?utm_source=price-check&utm_campaign=invoice-compare";

const HOME_PATH: Record<ToolLocale, string> = { en: "/", zh: "/zh" };
const GUIDE_PATH: Record<ToolLocale, string> = { en: "/guide", zh: "/zh/guide" };
const ABOUT_PATH: Record<ToolLocale, string> = { en: "/about", zh: "/zh/about" };
const PRIVACY_PATH: Record<ToolLocale, string> = { en: "/privacy", zh: "/zh/privacy" };

interface PickedFile {
  file: File;
  /** blob URL，换图或离开页面时释放 */
  url: string;
}

/** 涨跌百分比：保留一位到两位有效小数，正数带 + */
function formatPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  const text = pct.toFixed(2).replace(/\.?0+$/, "");
  return `${pct > 0 ? "+" : ""}${text}%`;
}

/** 单价可能小于 1（按枚、按 oz 计价），两位小数会把 0.125 抹平 */
function formatUnitMoney(value: number, currency: string | null): string {
  const symbol = currencySymbolOf(currency);
  const abs = Math.abs(value);
  // 大于 1 时保持两位小数，和账目金额的写法一致；小于 1 才放宽到四位
  const text =
    abs >= 1
      ? abs.toFixed(2)
      : abs
          .toFixed(4)
          .replace(/0+$/, "")
          .replace(/\.$/, "");
  return `${value < 0 ? "-" : ""}${symbol}${text}`;
}

function formatPrice(
  value: number,
  basis: PriceCheckItem["basis"],
  currency: string | null
): string {
  return basis === "unit_price" ? formatUnitMoney(value, currency) : formatMoney(value, currency);
}

function periodText(info: PriceCheckResponse["previous"]): string {
  if (info.period_start && info.period_end) return `${info.period_start} → ${info.period_end}`;
  return info.period_end ?? info.period_start ?? "—";
}

/** 上传槽：点击选图、拖拽放入、选完显示缩略图 */
function UploadSlot({
  label,
  hint,
  value,
  onPick,
  copy,
}: {
  label: string;
  hint: string;
  value: PickedFile | null;
  onPick: (file: File) => void;
  copy: ToolCopy;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function take(files: FileList | null) {
    const file = files?.[0];
    if (file) onPick(file);
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        take(event.dataTransfer.files);
      }}
      className={`rounded-2xl border-2 border-dashed p-4 transition-colors ${
        dragging ? "border-brand bg-brand/[0.04]" : "border-black/[0.08] bg-[#F8FAFC]"
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          take(event.target.files);
          // 清空 value，用户重选同一个文件时也能触发 change
          event.target.value = "";
        }}
      />

      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-sm font-bold text-[#0F172A]">{label}</span>
        <span className="text-[11px] text-[#94A3B8]">{hint}</span>
      </div>

      {value ? (
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value.url}
            alt=""
            className="h-40 w-full rounded-xl bg-white object-contain"
          />
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="truncate text-xs text-[#64748B]">{value.file.name}</p>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="shrink-0 text-xs font-semibold text-brand"
            >
              {copy.change}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-xl bg-white text-[#64748B] transition-colors hover:text-brand"
        >
          <Upload className="h-6 w-6" />
          <span className="text-sm font-semibold">{copy.choose}</span>
        </button>
      )}
    </div>
  );
}

function ItemRow({
  item,
  currency,
  copy,
}: {
  item: PriceCheckItem;
  currency: string | null;
  copy: ToolCopy;
}) {
  const up = item.change_amount > 0;
  const change = `${up ? "+" : ""}${formatPrice(item.change_amount, item.basis, currency)}${
    item.basis === "unit_price" && item.unit ? fill(copy.perUnit, { unit: item.unit }) : ""
  }`;

  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-[#0F172A]">{item.item_name}</p>
            <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[10px] text-[#64748B]">
              {item.basis === "unit_price" ? copy.basisUnit : copy.basisLine}
            </span>
          </div>

          <p className="mt-1.5 text-xs text-[#64748B]">
            {copy.previousShort}{" "}
            <span className="font-medium text-[#475569]">
              {formatPrice(item.previous_price, item.basis, currency)}
              {item.basis === "unit_price" && item.unit
                ? fill(copy.perUnit, { unit: item.unit })
                : ""}
            </span>
            <span className="mx-1.5 text-[#CBD5E1]">→</span>
            {copy.currentShort}{" "}
            <span className="font-semibold text-[#0F172A]">
              {formatPrice(item.current_price, item.basis, currency)}
              {item.basis === "unit_price" && item.unit
                ? fill(copy.perUnit, { unit: item.unit })
                : ""}
            </span>
          </p>

          {item.unit_changed ? (
            <p className="mt-1 text-[11px] leading-relaxed text-[#B45309]">
              {fill(copy.unitChanged, {
                from: item.previous_unit ?? "—",
                to: item.current_unit ?? "—",
              })}
            </p>
          ) : null}
        </div>

        <div className="shrink-0 text-right">
          <p
            className={`flex items-center justify-end gap-0.5 text-sm font-bold ${
              up ? "text-[#DC2626]" : "text-[#059669]"
            }`}
          >
            {up ? (
              <ArrowUpRight className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownRight className="h-3.5 w-3.5" />
            )}
            {formatPct(item.change_pct)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{change}</p>
        </div>
      </div>
    </li>
  );
}

export default function PriceCheckView({ locale }: { locale: ToolLocale }) {
  const t = COPY[locale];

  const [previous, setPrevious] = useState<PickedFile | null>(null);
  const [current, setCurrent] = useState<PickedFile | null>(null);
  const [stage, setStage] = useState<"upload" | "loading" | "result">("upload");
  const [result, setResult] = useState<PriceCheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [tab, setTab] = useState<"up" | "down">("up");
  const [copied, setCopied] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // 换图时释放上一张的 blob URL；组件卸载时也走这里
  useEffect(() => {
    return () => {
      if (previous) URL.revokeObjectURL(previous.url);
    };
  }, [previous]);

  useEffect(() => {
    return () => {
      if (current) URL.revokeObjectURL(current.url);
    };
  }, [current]);

  useEffect(() => {
    if (stage !== "loading") return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [stage]);

  useEffect(() => {
    if (stage === "result") {
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [stage]);

  function pickFile(side: "previous" | "current", file: File) {
    if (!file.type.startsWith("image/")) {
      setError(t.wrongType);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError(t.tooLarge);
      return;
    }

    setError(null);
    const picked = { file, url: URL.createObjectURL(file) };
    if (side === "previous") setPrevious(picked);
    else setCurrent(picked);
  }

  async function handleSubmit() {
    if (!previous || !current) {
      setError(t.missingFiles);
      return;
    }
    if (TURNSTILE_ENABLED && !turnstileToken) {
      setError(t.turnstileMissing);
      return;
    }

    setError(null);
    setElapsed(0);
    setStage("loading");

    const body = new FormData();
    body.append("previous", previous.file);
    body.append("current", current.file);

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

    try {
      const response = await fetch("/api/price-check", {
        method: "POST",
        body,
        headers: {
          // 页面语言显式传给代理，否则浏览器自带的 Accept-Language 可能与页面不一致。
          // 不用 X-Locale：middleware 会用它给根布局传 `<html lang>`，在 API 路径上会被覆盖成站点默认语言。
          "X-Page-Locale": locale,
          ...(turnstileToken ? { "X-Turnstile-Token": turnstileToken } : {}),
        },
        signal: controller.signal,
      });

      const data = (await response.json().catch(() => null)) as
        | (PriceCheckResponse & { detail?: string })
        | { detail?: string }
        | null;

      if (!response.ok) {
        const detail = data && "detail" in data ? data.detail : undefined;
        throw new Error(detail || t.requestFailed);
      }
      if (!data || !("summary" in data)) {
        throw new Error(t.requestFailed);
      }

      setResult(data as PriceCheckResponse);
      setTab(data.summary.increased > 0 ? "up" : "down");
      setStage("result");
    } catch (e) {
      const message =
        e instanceof Error && e.name === "AbortError"
          ? t.timeout
          : e instanceof Error
            ? e.message
            : t.requestFailed;
      setError(message);
      setStage("upload");
    } finally {
      window.clearTimeout(timer);
      // Turnstile 的 token 一次性，无论成功失败都换一张新的
      setTurnstileToken("");
      setTurnstileKey((value) => value + 1);
    }
  }

  function restart() {
    setStage("upload");
    setResult(null);
    setPrevious(null);
    setCurrent(null);
    setError(null);
    setTab("up");
    setElapsed(0);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 浏览器拒绝剪贴板时静默失败，用户可以手动复制地址栏
    }
  }

  const progressMessage =
    elapsed < 6
      ? t.progress[0]
      : elapsed < 55
        ? t.progress[1]
        : elapsed < 85
          ? t.progress[2]
          : t.progress[3];

  const switchHref = locale === "zh" ? "/price-check" : "/zh/price-check";
  const switchLabel = locale === "zh" ? "English" : "中文";

  const stats = result
    ? [
        { label: t.statMatched, value: result.summary.matched, tone: "text-[#0F172A]" },
        { label: t.statUp, value: result.summary.increased, tone: "text-[#DC2626]" },
        { label: t.statDown, value: result.summary.decreased, tone: "text-[#059669]" },
        { label: t.statUnchanged, value: result.summary.unchanged, tone: "text-[#64748B]" },
      ]
    : [];

  const items = result ? (tab === "up" ? result.increases : result.decreases) : [];

  return (
    <div className="relative left-1/2 w-screen -translate-x-1/2 overflow-x-clip bg-[#F8FAFC] text-[#0F172A]">
      {/* ── 顶部导航 ─────────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-black/[0.06] bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <Link href={HOME_PATH[locale]} className="flex shrink-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="SortReceipts" width={32} height={32} className="h-8 w-8" />
            <span className="text-[15px] font-extrabold tracking-tight">SortReceipts</span>
            <span className="hidden rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-semibold text-[#1D4ED8] sm:inline">
              {t.toolName}
            </span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link
              href={switchHref}
              hrefLang={locale === "zh" ? "en" : "zh-CN"}
              className="px-2 py-1.5 text-xs font-medium text-[#475569] transition-colors hover:text-[#0F172A]"
            >
              {switchLabel}
            </Link>
            <Link
              href="/auth/login"
              className="hidden px-2 py-1.5 text-sm font-medium text-[#475569] transition-colors hover:text-[#0F172A] sm:inline-flex"
            >
              {t.signIn}
            </Link>
            <Link
              href={REGISTER_HREF}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-3 py-2 text-xs font-semibold text-white shadow-[0_6px_16px_-6px_rgba(37,99,235,0.7)] transition-transform hover:-translate-y-0.5 sm:px-4 sm:text-sm"
            >
              {t.startFree}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* ── 首屏 ─────────────────────────────────────────── */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute inset-0 bg-[radial-gradient(70%_55%_at_50%_0%,#E0EAFF_0%,#F8FAFC_70%)]" />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(11,18,32,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(11,18,32,0.035)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(55%_55%_at_50%_20%,#000_10%,transparent_100%)]" />
        </div>

        <div className="relative mx-auto max-w-3xl px-5 pb-9 pt-10 text-center sm:pt-14">
          <span className="inline-flex items-center gap-2 rounded-full border border-brand/20 bg-white/80 px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8] backdrop-blur">
            <Sparkles className="h-3.5 w-3.5" />
            {t.badge}
          </span>

          <h1 className="mt-5 text-[2rem] font-extrabold leading-[1.08] tracking-[-0.035em] [text-wrap:balance] sm:text-[2.75rem]">
            {t.title}
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-[#475569] sm:text-base">
            {t.subtitle}
          </p>

          <div className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs font-medium text-[#475569]">
            {[t.trustNoAccount, t.trustFree, t.trustPrivacy].map((item) => (
              <span key={item} className="inline-flex items-center gap-1">
                <Check className="h-3 w-3 text-brand" />
                {item}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── 工具本体 ─────────────────────────────────────── */}
      <main className="mx-auto max-w-4xl px-5 pb-16">
        <div
          ref={cardRef}
          className="scroll-mt-24 rounded-3xl border border-black/[0.06] bg-white p-5 shadow-[0_24px_60px_-40px_rgba(16,24,40,0.45)] sm:p-8"
        >
          {stage === "loading" ? (
            <div className="py-10 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand/10">
                <Loader2 className="h-6 w-6 animate-spin text-brand" />
              </span>
              <p className="mt-5 text-base font-bold">{t.submitting}</p>
              <p className="mt-1 text-sm text-[#64748B]">{progressMessage}</p>
              <p className="mt-2 text-xs text-[#94A3B8]">
                {fill(t.progressElapsed, { n: elapsed })}
              </p>
              <div className="mx-auto mt-5 h-1.5 w-60 overflow-hidden rounded-full bg-brand/10">
                <div
                  className="h-full rounded-full bg-brand transition-all duration-500"
                  style={{ width: `${Math.min(92, 8 + elapsed * 1.1)}%` }}
                />
              </div>
            </div>
          ) : stage === "result" && result ? (
            <div>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
                    {t.resultEyebrow}
                  </p>
                  <h2 className="mt-2 text-2xl font-extrabold leading-tight tracking-tight">
                    {result.summary.increased > 0
                      ? fill(t.resultTitle, {
                          n: result.summary.increased,
                          pct: formatPct(result.average_increase_pct),
                        })
                      : t.resultTitleNone}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                    {fill(t.resultSub, {
                      matched: result.summary.matched,
                      up: result.summary.increased,
                      down: result.summary.decreased,
                      flat: result.summary.unchanged,
                    })}
                  </p>
                  {result.summary.only_previous + result.summary.only_current > 0 ? (
                    <p className="mt-1 text-xs text-[#94A3B8]">
                      {fill(t.onlyNote, {
                        n: result.summary.only_previous + result.summary.only_current,
                      })}
                    </p>
                  ) : null}
                </div>

                <div className="shrink-0 rounded-2xl bg-[#F8FAFC] px-4 py-3 text-left sm:text-right">
                  <p className="text-[11px] uppercase tracking-wide text-[#94A3B8]">
                    {t.resultSupplier}
                  </p>
                  <p className="mt-0.5 text-sm font-bold">{result.supplier_name ?? "—"}</p>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {t.previousShort} {periodText(result.previous)}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {t.currentShort} {periodText(result.current)}
                  </p>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {stats.map((stat) => (
                  <div key={stat.label} className="rounded-xl bg-[#F8FAFC] px-3 py-3 text-center">
                    <p className={`text-xl font-extrabold ${stat.tone}`}>{stat.value}</p>
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">{stat.label}</p>
                  </div>
                ))}
              </div>

              {result.warnings.length > 0 ? (
                <div className="mt-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                    <div>
                      <p className="text-xs font-bold text-[#92400E]">{t.warningTitle}</p>
                      <ul className="mt-1 space-y-1 text-xs leading-relaxed text-[#92400E]/80">
                        {result.warnings.map((warning) => (
                          <li key={warning}>· {warning}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="mt-6 flex gap-2">
                <button
                  type="button"
                  onClick={() => setTab("up")}
                  className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                    tab === "up"
                      ? "border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]"
                      : "border-black/[0.08] bg-white text-[#64748B] hover:border-black/20"
                  }`}
                >
                  {fill(t.tabUp, { n: result.summary.increased })}
                </button>
                <button
                  type="button"
                  onClick={() => setTab("down")}
                  className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                    tab === "down"
                      ? "border-[#6EE7B7] bg-[#ECFDF5] text-[#047857]"
                      : "border-black/[0.08] bg-white text-[#64748B] hover:border-black/20"
                  }`}
                >
                  {fill(t.tabDown, { n: result.summary.decreased })}
                </button>
              </div>

              {items.length > 0 ? (
                <ul className="mt-2 divide-y divide-black/[0.06]">
                  {items.map((item) => (
                    <ItemRow
                      key={item.item_name}
                      item={item}
                      currency={result.currency}
                      copy={t}
                    />
                  ))}
                </ul>
              ) : (
                <p className="py-8 text-center text-sm text-[#64748B]">
                  {tab === "up" ? t.emptyUp : t.emptyDown}
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
                <p className="text-[11px] text-[#94A3B8]">
                  {result.remaining > 0
                    ? fill(t.remaining, { n: result.remaining })
                    : t.remainingZero}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={restart}
                    className="rounded-full border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#475569] transition-colors hover:border-black/20"
                  >
                    {t.compareAgain}
                  </button>
                  <button
                    type="button"
                    onClick={copyLink}
                    className="inline-flex items-center gap-1 rounded-full border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#475569] transition-colors hover:border-black/20"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    {copied ? t.copied : t.share}
                  </button>
                </div>
              </div>

              <div className="relative mt-6 overflow-hidden rounded-2xl bg-[#0F172A] p-5 text-white sm:p-6">
                <div className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-brand/30 blur-[60px]" />
                <div className="relative">
                  <p className="text-base font-bold">{t.ctaTitle}</p>
                  <p className="mt-1 max-w-lg text-xs leading-relaxed text-white/60">{t.ctaSub}</p>
                  <Link
                    href={REGISTER_HREF}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-white transition-transform hover:-translate-y-0.5"
                  >
                    {t.ctaButton}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>

              <p className="mt-4 text-[11px] leading-relaxed text-[#94A3B8]">{t.disclaimer}</p>
            </div>
          ) : (
            <div>
              <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
                {t.uploadTitle}
              </h2>
              <p className="mt-1 text-sm text-[#64748B]">{t.uploadSub}</p>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <UploadSlot
                  label={t.previous}
                  hint={t.previousHint}
                  value={previous}
                  onPick={(file) => pickFile("previous", file)}
                  copy={t}
                />
                <UploadSlot
                  label={t.current}
                  hint={t.currentHint}
                  value={current}
                  onPick={(file) => pickFile("current", file)}
                  copy={t}
                />
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-[#94A3B8]">{t.fileHint}</p>

              {TURNSTILE_ENABLED ? (
                <div className="mt-4">
                  <Turnstile onToken={setTurnstileToken} resetKey={turnstileKey} />
                </div>
              ) : null}

              {error ? (
                <div className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs leading-relaxed text-[#B91C1C]">
                  {error}
                </div>
              ) : null}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={!previous || !current || (TURNSTILE_ENABLED && !turnstileToken)}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-brand px-6 py-3.5 text-sm font-bold text-white shadow-[0_12px_26px_-10px_rgba(37,99,235,0.8)] transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 sm:w-auto"
              >
                <ScanLine className="h-4 w-4" />
                {t.submit}
              </button>

              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-[#64748B]">
                {[t.trustNoAccount, t.trustFree, t.trustPrivacy].map((item) => (
                  <span key={item} className="inline-flex items-center gap-1">
                    <Check className="h-3 w-3 text-brand" />
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          {t.howSteps.map((step, index) => (
            <div
              key={step}
              className="flex items-center gap-3 rounded-2xl border border-black/[0.06] bg-white px-4 py-3"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand/10 text-xs font-bold text-[#1D4ED8]">
                {index + 1}
              </span>
              <p className="text-xs font-semibold text-[#475569]">{step}</p>
            </div>
          ))}
        </div>
      </main>

      {/* ── 页脚 ─────────────────────────────────────────── */}
      <footer className="border-t border-black/[0.06] bg-white py-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-5 text-xs text-[#94A3B8] sm:flex-row sm:items-center sm:justify-between">
          <p>{t.footerNote}</p>
          <nav className="flex flex-wrap gap-5 font-medium" aria-label="Footer">
            <Link href={GUIDE_PATH[locale]} className="transition-colors hover:text-[#0F172A]">
              {t.guide}
            </Link>
            <Link href={ABOUT_PATH[locale]} className="transition-colors hover:text-[#0F172A]">
              {t.about}
            </Link>
            <Link href={PRIVACY_PATH[locale]} className="transition-colors hover:text-[#0F172A]">
              {t.privacyLink}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
