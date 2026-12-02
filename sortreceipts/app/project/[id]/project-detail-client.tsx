"use client";

import { currencySymbolOf, formatMoney, SUPPORTED_CURRENCIES } from "@/lib/currency";
import { useState, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/page-header";
import PriceHistoryCard from "@/components/price-history-card";
import StatCard from "@/components/stat-card";
import RecordCard from "@/components/record-card";
import TabBar from "@/components/tab-bar";
import { formatAmount } from "@/lib/utils";
import { CATEGORIES, categoryLabel } from "@/lib/constants";
import { deleteRecord, getRecords } from "@/lib/actions/record-actions";
import { deleteProject, updateProjectCurrency } from "@/lib/actions/project-actions";
import {
  createIntakeLink,
  revokeIntakeLink,
  type IntakeSummaryView,
} from "@/lib/actions/intake-actions";
import type { CreditSummaryView } from "@/lib/actions/credit-actions";
import type { ReviewQueueView } from "@/lib/actions/review-actions";
import type { ReconciliationSummaryView } from "@/lib/actions/reconciliation-actions";
import type {
  Finding,
  ProjectFindings,
  OutstandingInvoices,
  OutstandingMonth,
} from "@/lib/actions/project-actions";
import type { PriceRadar } from "@/lib/actions/price-actions";
import { useToast } from "@/components/toast";
import { useI18n } from "@/lib/i18n";
import { RecordItem } from "@/types/record";
import CategoryTag from "@/components/category-tag";
import FilterBar from "./filter-bar";
import SearchBar from "./search-bar";
import IncomeModal from "./income-modal";
import ProjectMenuModal from "./project-menu-modal";

interface Stats {
  projectName: string;
  recordCount: number;
  totalIncome: number;
  totalExpense: number;
  grossProfit: number;
  costByCategory: { code: string; name: string; amount: number }[];
}

type Record = RecordItem;

export default function ProjectDetailClient({
  projectId,
  currency,
  stats,
  initialRecords,
  initialNextCursor,
  findings,
  outstanding,
  priceRadar,
  intakeSummary,
  creditSummary,
  reviewQueue,
  reconciliation,
}: {
  projectId: string;
  /** 项目记账币种，金额显示按它走 */
  currency: string;
  stats: Stats;
  initialRecords: Record[];
  initialNextCursor: string | null;
  /** 本月异常，取不到时为 null，整张卡不显示 */
  findings: ProjectFindings | null;
  /** 待补票据，取不到时为 null，整张卡不显示 */
  outstanding: OutstandingInvoices | null;
  /** 最近一次进价对比上一次，取不到时为 null，卡片改为空态提示 */
  priceRadar: PriceRadar | null;
  /** 本月收票回执与客户进度链接，取不到时为 null，整张卡不显示 */
  intakeSummary: IntakeSummaryView | null;
  /** 红票与待收提醒，取不到或没有数据时为 null */
  creditSummary: CreditSummaryView | null;
  /** 低置信度复核队列，取不到时为 null，整张卡不显示 */
  reviewQueue: ReviewQueueView | null;
  /** 送货勾稽差异计数，取不到时为 null，整张卡不显示 */
  reconciliation: ReconciliationSummaryView | null;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const { t } = useI18n();
  // 币种可以改：老项目建的时候还没这个字段，一律是 USD。
  // 改的是显示口径，已经存下的金额不换算。
  const [currencyCode, setCurrencyCode] = useState(currency);

  async function handleCurrencyChange(code: string) {
    if (code === currencyCode) return;
    setCurrencyCode(code);
    try {
      await updateProjectCurrency(projectId, code);
      showToast(t("common.saved"), "success");
      router.refresh();
    } catch {
      setCurrencyCode(currency);
      showToast(t("common.saveFail"), "error");
    }
  }
  const [records, setRecords] = useState(initialRecords);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [swipedId, setSwipedId] = useState<string | null>(null);
  const [showProjectMenu, setShowProjectMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterDirection, setFilterDirection] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const touchStartX = useRef(0);
  const touchCurrentId = useRef<string | null>(null);

  // 搜索和筛选
  const filteredRecords = records.filter((r) => {
    if (filterCategory && r.categoryCode !== filterCategory) return false;
    if (filterDirection && r.direction !== filterDirection) return false;
    if (filterDateFrom && r.invoiceDate && r.invoiceDate < filterDateFrom) return false;
    if (filterDateTo && r.invoiceDate && r.invoiceDate > filterDateTo + "9999") return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchMerchant = r.merchantName?.toLowerCase().includes(q);
      const matchAmount = r.amount.toString().includes(q);
      const matchDate = r.invoiceDate?.includes(q);
      // 按当前语言下的分类名匹配。用中文名匹配的话，英文用户搜 "Rent" 永远搜不到
        const matchCat = categoryLabel(r.categoryCode, t).toLowerCase().includes(q.toLowerCase());
      const matchRawText = r.rawText?.toLowerCase().includes(q);
      if (!matchMerchant && !matchAmount && !matchDate && !matchCat && !matchRawText) return false;
    }
    return true;
  });

  const hasActiveFilter = Boolean(filterCategory || filterDirection || filterDateFrom || filterDateTo || searchQuery);

  function clearAllFilters() {
    setSearchQuery("");
    setFilterCategory("");
    setFilterDirection("");
    setFilterDateFrom("");
    setFilterDateTo("");
  }

  const handleTouchStart = useCallback((recordId: string, e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchCurrentId.current = recordId;
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    const id = touchCurrentId.current;
    if (!id) return;
    if (deltaX < -40) {
      setSwipedId(id);
    } else if (deltaX > 40) {
      setSwipedId(null);
    }
    touchCurrentId.current = null;
  }, []);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await getRecords(projectId, nextCursor);
      setRecords((prev) => [...prev, ...result.items]);
      setNextCursor(result.nextCursor);
    } catch {
      showToast(t("common.loadFail"), "error");
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleDeleteRecord(recordId: string) {
    setDeletingId(recordId);
    try {
      await deleteRecord(recordId);
      setRecords((prev) => prev.filter((r) => r.id !== recordId));
      showToast(t("common.recordDeleted"), "success");
    } catch {
      showToast(t("common.deleteFail"), "error");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDeleteProject() {
    await deleteProject(projectId);
    showToast(t("common.deleted"), "success");
    router.push("/");
    router.refresh();
  }

  return (
    <div className="pb-16 min-h-screen bg-[#F8FAFC] lg:pb-10">
      <PageHeader
        title={stats.projectName}
        showBack
        onBack={() => router.push("/")}
        rightAction={
          <button
            onClick={() => setShowProjectMenu(true)}
            className="text-[#475569] p-1"
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
              <circle cx="10" cy="4" r="1.5" />
              <circle cx="10" cy="10" r="1.5" />
              <circle cx="10" cy="16" r="1.5" />
            </svg>
          </button>
        }
      />

      <div className="px-4 pt-1 space-y-4 lg:grid lg:grid-cols-3 lg:items-start lg:gap-5 lg:space-y-0 lg:px-10 lg:pt-6">
        {/* 左栏：统计、成本分布、操作入口。手机上按顺序从上往下排 */}
        <div className="space-y-4 lg:col-span-1">
        {/* 统计卡片 */}
        <StatRow stats={stats} t={t} currency={currencyCode} />

        {/* 记账币种：改的是显示口径，已存金额不换算 */}
        <div className="bg-white rounded-md p-3 shadow-card">
          <label className="block text-xs text-[#64748B] mb-2">{t("home.currency")}</label>
          <select
            value={currencyCode}
            onChange={(e) => handleCurrencyChange(e.target.value)}
            className="w-full border border-[#E2E8F0] rounded-lg px-2.5 py-2 text-sm bg-white focus:border-brand focus:outline-none"
          >
            {SUPPORTED_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code} {currencySymbolOf(code)}
              </option>
            ))}
          </select>
        </div>

        {/* 成本分类可视化 */}
        {stats.costByCategory && stats.costByCategory.length > 0 && (
          <CostCategoryChart categories={stats.costByCategory} t={t} currency={currencyCode} />
        )}

        {/* 操作按钮 */}
        <ActionButtons
          projectId={projectId}
          onAddIncome={() => setShowIncomeModal(true)}
          t={t}
        />
        </div>

        {/* 右栏：记录列表与筛选 */}
        <div className="space-y-4 lg:col-span-2">
        {/* 收票回执：本月收到几份、识别结果如何，以及客户免登录补票链接 */}
        {intakeSummary && (
          <IntakeReceiptCard summary={intakeSummary} projectId={projectId} t={t} />
        )}
        {/* 本月发现：异常从交付包里提出来，每次打开项目都能看见 */}
        {findings && (
          <FindingsCard
            findings={findings}
            currency={currencyCode}
            projectId={projectId}
            t={t}
          />
        )}
        {/* 待补票据：缺票支出按月份/供应商列出来，可复制提醒文案 */}
        {outstanding && (
          <OutstandingCard
            data={outstanding}
            projectName={stats.projectName}
            projectId={projectId}
            clientPath={intakeSummary?.link ? `/i/${intakeSummary.link.token}` : null}
            currency={currencyCode}
            t={t}
          />
        )}
        {/* 红票与待收：未关联红票、逾期待收提醒 */}
        {creditSummary && (
          <CreditCard data={creditSummary} projectId={projectId} currency={currencyCode} t={t} />
        )}
        {/* 复核队列：识别没把握、缺字段、疑似重复的票据集中处理 */}
        {reviewQueue && reviewQueue.total > 0 && (
          <ReviewCard data={reviewQueue} projectId={projectId} t={t} />
        )}
        {/* 送货勾稽：已送未开票、已开票未送、退货未红冲与补送重复 */}
        {reconciliation && <ReconciliationCard data={reconciliation} projectId={projectId} t={t} />}
        {/* 供应商价格：同一商品按月对比，回答「这家是不是涨价了」 */}
        <PriceHistoryCard projectId={projectId} radar={priceRadar} />

        {/* AI 经营分析入口 */}
        <AnalysisEntry projectId={projectId} t={t} />

        {/* 记录头部 — 计数 + 多选/筛选/报表 */}
        <RecordHeader
          count={filteredRecords.length}
          total={records.length}
          selectMode={selectMode}
          hasActiveFilter={hasActiveFilter}
          onToggleSelect={() => {
            setSelectMode(!selectMode);
            setSelectedIds(new Set());
          }}
          onToggleFilter={() => setShowFilterBar(!showFilterBar)}
          onViewReport={() => router.push(`/report/${projectId}`)}
          t={t}
        />

        {/* 批量操作栏 */}
        {selectMode && (
          <BatchActionBar
            filteredCount={filteredRecords.length}
            selectedCount={selectedIds.size}
            batchDeleting={batchDeleting}
            onToggleSelectAll={() => {
              const allIds = new Set(filteredRecords.map((r) => r.id));
              setSelectedIds(selectedIds.size === filteredRecords.length ? new Set() : allIds);
            }}
            onDeleteSelected={async () => {
              setBatchDeleting(true);
              try {
                for (const id of selectedIds) {
                  await deleteRecord(id);
                }
                setRecords((prev) => prev.filter((r) => !selectedIds.has(r.id)));
                setSelectedIds(new Set());
                setSelectMode(false);
                showToast(`${t("common.deleted")} ${selectedIds.size} ${t("report.records")}`, "success");
                router.refresh();
              } catch {
                showToast(t("common.deleteFail"), "error");
              } finally {
                setBatchDeleting(false);
              }
            }}
            t={t}
          />
        )}

        {/* 搜索栏 */}
        <SearchBar value={searchQuery} onChange={setSearchQuery} />

        {/* 分类筛选条 */}
        <FilterBar
          showFilterBar={showFilterBar}
          hasActiveFilter={hasActiveFilter}
          filterCategory={filterCategory}
          filterDirection={filterDirection}
          filterDateFrom={filterDateFrom}
          filterDateTo={filterDateTo}
          onToggle={() => setShowFilterBar(!showFilterBar)}
          onSetCategory={setFilterCategory}
          onSetDirection={setFilterDirection}
          onSetDateFrom={setFilterDateFrom}
          onSetDateTo={setFilterDateTo}
          onClearFilters={clearAllFilters}
        />

        {/* 记录列表：手机用卡片（可左滑删除），桌面用表格 */}
        {filteredRecords.length === 0 && records.length > 0 ? (
          <EmptyFiltered onClear={clearAllFilters} t={t} />
        ) : records.length === 0 ? (
          <EmptyRecords t={t} />
        ) : (
          <>
          <div className="lg:hidden">
            <RecordList
              records={filteredRecords}
              swipedId={swipedId}
              selectedIds={selectedIds}
              deletingId={deletingId}
              selectMode={selectMode}
              projectId={projectId}
              onSwipeStart={handleTouchStart}
              onSwipeEnd={handleTouchEnd}
              onSelect={(id) => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                });
              }}
              onDelete={handleDeleteRecord}
              onLoadMore={handleLoadMore}
              nextCursor={nextCursor}
              loadingMore={loadingMore}
              currency={currencyCode}
              t={t}
            />
          </div>
          <RecordTable
            records={filteredRecords}
            projectId={projectId}
            deletingId={deletingId}
            onDelete={handleDeleteRecord}
            onLoadMore={handleLoadMore}
            nextCursor={nextCursor}
            loadingMore={loadingMore}
            currency={currencyCode}
            t={t}
          />
          </>
        )}
        </div>
      </div>

      {/* 弹窗 */}
      {showProjectMenu && (
        <ProjectMenuModal
          projectName={stats.projectName}
          projectId={projectId}
          confirmDelete={confirmDelete}
          onConfirmDelete={() => setConfirmDelete(true)}
          onCancelDelete={() => setConfirmDelete(false)}
          onClose={() => setShowProjectMenu(false)}
          onDeleteProject={handleDeleteProject}
          onViewReport={() => {
            setShowProjectMenu(false);
            router.push(`/report/${projectId}`);
          }}
          showToast={showToast}
        />
      )}

      {showIncomeModal && (
        <IncomeModal
          projectId={projectId}
          onClosed={() => setShowIncomeModal(false)}
          onSuccess={() => {
            setShowIncomeModal(false);
            router.refresh();
          }}
          showToast={showToast}
        />
      )}

      <TabBar projectId={projectId} />
    </div>
  );
}

/** 统计卡片行：手机横排三个，桌面左栏里改成竖排 */
function StatRow({ stats, t, currency }: { stats: Stats; t: (key: string) => string; currency: string }) {
  const symbol = currencySymbolOf(currency);
  return (
    <div className="flex gap-2 lg:flex-col">
      <StatCard label={t("project.totalIncome")} value={`${symbol}${formatAmount(stats.totalIncome)}`} color="#059669" />
      <StatCard label={t("project.totalExpense")} value={`${symbol}${formatAmount(stats.totalExpense)}`} color="#DC2626" />
      <StatCard
        label={t("project.grossProfit")}
        value={`${symbol}${formatAmount(stats.grossProfit)}`}
        color={stats.grossProfit >= 0 ? "#059669" : "#DC2626"}
      />
    </div>
  );
}

/** 成本分类可视化 */
function CostCategoryChart({ categories, t, currency }: { categories: { code: string; name: string; amount: number }[]; t: (key: string) => string; currency: string }) {
  const symbol = currencySymbolOf(currency);
  const maxAmount = categories[0]?.amount || 1;
  return (
    <div className="bg-white rounded-md p-3 shadow-card animate-fade-in-up stagger-1">
      <h3 className="text-sm font-semibold text-[#0F172A] mb-2">{t("project.costCategory")}</h3>
      <div className="space-y-2">
        {categories.map((cat) => {
          const percent = maxAmount > 0 ? (cat.amount / maxAmount) * 100 : 0;
          const catInfo = CATEGORIES.find((c) => c.code === cat.code);
          const barColor = catInfo?.color || "#64748B";
          return (
            <div key={cat.code}>
              <div className="flex items-center justify-between mb-0.5">
                <CategoryTag code={cat.code} />
                <span className="text-xs font-medium text-[#0F172A]">
                  {symbol}{formatAmount(cat.amount)}
                </span>
              </div>
              <div className="h-2 bg-[#F8FAFC] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${percent}%`, backgroundColor: barColor }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 上传/添加收入按钮 */
function ActionButtons({ projectId, onAddIncome, t }: { projectId: string; onAddIncome: () => void; t: (key: string) => string }) {
  const router = useRouter();
  return (
    <div className="flex gap-2 animate-fade-in-up stagger-2">
      <button
        onClick={() => router.push(`/upload?project=${projectId}`)}
        className="flex-1 bg-brand text-white py-2.5 rounded-xl text-sm font-medium btn-press"
      >
        {t("project.photoUpload")}
      </button>
      <button
        onClick={onAddIncome}
        className="flex-1 bg-[#059669] text-white py-2.5 rounded-xl text-sm font-medium btn-press"
      >
        {t("project.addIncome")}
      </button>
    </div>
  );
}

/**
 * 收票回执：本月收到几份、每份处理到哪一步。
 *
 * 客户链接只展示项目名、收到/待补计数与文件名，不含金额与原图；
 * 重新生成会撤销旧链接，所以只在用户明确点击时调用。
 */
function IntakeReceiptCard({
  summary,
  projectId,
  t,
}: {
  summary: IntakeSummaryView;
  projectId: string;
  t: (key: string) => string;
}) {
  const { showToast } = useToast();
  const [link, setLink] = useState(summary.link);
  const [busy, setBusy] = useState(false);

  const statusKey: { [key: string]: string } = {
    received: "intake.status.received",
    recognized: "intake.status.recognized",
    needs_review: "intake.status.needsReview",
    failed: "intake.status.failed",
    skipped: "intake.status.skipped",
  };
  const statusColor: { [key: string]: string } = {
    received: "bg-[#EFF6FF] text-[#1D4ED8]",
    recognized: "bg-[#ECFDF5] text-[#047857]",
    needs_review: "bg-[#FFFBEB] text-[#B45309]",
    failed: "bg-[#FEF2F2] text-[#B91C1C]",
    skipped: "bg-[#F1F5F9] text-[#64748B]",
  };
  const channelKey: { [key: string]: string } = {
    email: "intake.channel.email",
    upload: "intake.channel.upload",
    link: "intake.channel.link",
  };

  async function handleCopy() {
    let current = link;
    if (!current) {
      setBusy(true);
      current = await createIntakeLink(projectId);
      setBusy(false);
      if (!current) {
        showToast(t("intake.linkFailed"), "error");
        return;
      }
      setLink(current);
    }
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    try {
      await navigator.clipboard.writeText(`${origin}/i/${current.token}`);
      showToast(t("intake.linkCopied"), "success");
    } catch {
      showToast(t("pack.copyFailed"), "error");
    }
  }

  async function handleRegenerate() {
    setBusy(true);
    const next = await createIntakeLink(projectId, true);
    setBusy(false);
    if (!next) {
      showToast(t("intake.linkFailed"), "error");
      return;
    }
    setLink(next);
    showToast(t("intake.linkCreated"), "success");
  }

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("intake.cardTitle")}</h3>
          <p className="text-xs text-[#64748B] mt-1">
            {t("intake.cardSubtitle").replace("{n}", String(summary.total))}
          </p>
          {summary.total > 0 && (
            <p className="text-[11px] text-[#94A3B8] mt-0.5">
              {t("intake.cardStats")
                .replace("{ok}", String(summary.counts.recognized))
                .replace("{review}", String(summary.counts.needs_review + summary.counts.received))
                .replace("{failed}", String(summary.counts.failed))}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button onClick={handleCopy} disabled={busy} className="text-xs text-brand btn-press disabled:opacity-50">
            {t("intake.copyLink")}
          </button>
          {link && (
            <button
              onClick={handleRegenerate}
              disabled={busy}
              className="text-[11px] text-[#94A3B8] btn-press disabled:opacity-50"
            >
              {t("intake.regenerate")}
            </button>
          )}
        </div>
      </div>

      {!link && (
        <p className="mt-2 text-[11px] text-[#94A3B8] leading-relaxed">{t("intake.noLink")}</p>
      )}

      {summary.recent.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {summary.recent.slice(0, 5).map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-xs">
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  statusColor[r.status] ?? statusColor.skipped
                }`}
              >
                {t(statusKey[r.status] ?? "intake.status.received")}
              </span>
              <span className="min-w-0 flex-1 truncate text-[#475569]">
                {r.originalName || t("intake.unnamed")}
              </span>
              <span className="shrink-0 text-[10px] text-[#94A3B8]">
                {channelKey[r.channel] ? t(channelKey[r.channel]) : r.channel} ·{" "}
                {r.createdAt.slice(5, 16).replace("T", " ")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-[#64748B]">{t("intake.noRecent")}</p>
      )}

      {link && (
        <p className="mt-2.5 text-[10px] text-[#94A3B8]">
          {t("intake.expires").replace("{date}", link.expiresAt.slice(0, 10))}
        </p>
      )}
    </div>
  );
}

/**
 * 红票与贷项：未关联红票、待收提醒与逾期。
 *
 * 点击任一行进入结果页，在那里关联原票或维护提醒。
 */
function CreditCard({
  data,
  projectId,
  currency,
  t,
}: {
  data: CreditSummaryView;
  projectId: string;
  currency: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  if (data.unmatchedCount === 0 && data.openCount === 0 && data.receivedMonthCount === 0) {
    return null;
  }

  const unmatched = data.unmatchedRed.slice(0, 3);
  const open = data.openExpectations.slice(0, 3);

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-[#0F172A]">{t("credit.cardTitle")}</h3>
        <span className="text-[11px] text-[#94A3B8]">
          {t("credit.cardCounts")
            .replace("{unmatched}", String(data.unmatchedCount))
            .replace("{open}", String(data.openCount))
            .replace("{received}", String(data.receivedMonthCount))}
        </span>
      </div>

      {unmatched.length > 0 && (
        <div className="mt-2.5">
          <p className="text-[11px] font-medium text-[#B91C1C]">{t("credit.unmatchedTitle")}</p>
          <ul className="mt-1 space-y-1">
            {unmatched.map((r) => (
              <li key={r.id}>
                <button
                  onClick={() => router.push(`/result?recordId=${r.id}&project=${projectId}`)}
                  className="flex w-full items-baseline justify-between gap-2 text-left text-xs hover:bg-[#F8FAFC]"
                >
                  <span className="min-w-0 truncate text-[#475569]">
                    {r.merchantName || t("outstanding.noMerchant")}
                    {r.invoiceDate ? ` · ${r.invoiceDate}` : ""}
                  </span>
                  <span className="shrink-0 font-medium text-[#B91C1C]">
                    {formatMoney(Math.abs(r.amount), currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open.length > 0 && (
        <div className="mt-3">
          <p className="text-[11px] font-medium text-[#B45309]">{t("credit.openTitle")}</p>
          <ul className="mt-1 space-y-1">
            {open.map((e) => (
              <li key={e.id}>
                <button
                  onClick={() => router.push(`/result?recordId=${e.recordId}&project=${projectId}`)}
                  className="flex w-full items-baseline justify-between gap-2 text-left text-xs hover:bg-[#F8FAFC]"
                >
                  <span className="min-w-0 truncate text-[#475569]">
                    {e.merchantName || t("outstanding.noMerchant")}
                    {e.expectedDate ? ` · ${e.expectedDate}` : ""}
                    {e.overdue ? (
                      <span className="ml-1 text-[10px] font-medium text-[#B91C1C]">
                        {t("credit.overdue")}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-[#92400E]">
                    {e.expectedAmount === null ? "-" : formatMoney(e.expectedAmount, currency)}
                    {e.receivedAmount > 0
                      ? ` · ${t("credit.receivedShort").replace("{amount}", formatMoney(e.receivedAmount, currency))}`
                      : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * 复核队列入口：识别没把握、缺字段、非票据、疑似重复的票据集中在复核页处理。
 *
 * 这里只显示总数与四类原因，避免项目页被细节撑满。
 */
function ReviewCard({
  data,
  projectId,
  t,
}: {
  data: ReviewQueueView;
  projectId: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  const missingFields =
    data.counts.missing_amount + data.counts.missing_merchant + data.counts.missing_date;
  const rows: Array<[string, number]> = [
    ["review.lowConfidence", data.counts.low_confidence],
    ["review.missingFields", missingFields],
    ["review.nonInvoice", data.counts.non_invoice],
    ["review.duplicate", data.counts.suspected_duplicate],
    ["review.reason.unmatched_red", data.counts.unmatched_red],
  ];

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("review.cardTitle")}</h3>
          <p className="text-xs text-[#64748B] mt-1">
            {t("review.cardSubtitle").replace("{n}", String(data.total))}
          </p>
        </div>
        <button
          onClick={() => router.push(`/project/${projectId}/review`)}
          className="shrink-0 text-xs text-brand btn-press"
        >
          {t("review.open")} →
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {rows
          .filter(([, n]) => n > 0)
          .map(([key, n]) => (
            <span
              key={key}
              className="rounded bg-[#FFFBEB] px-2 py-0.5 text-[11px] text-[#B45309]"
            >
              {t(key)} {n}
            </span>
          ))}
      </div>
    </div>
  );
}

/** 送货勾稽入口：只显示差异计数，明细在勾稽页 */
function ReconciliationCard({
  data,
  projectId,
  t,
}: {
  data: ReconciliationSummaryView;
  projectId: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  const diffRows: Array<[string, number]> = [
    ["recon.diffDelivered", data.delivered_not_invoiced],
    ["recon.diffInvoiced", data.invoiced_not_delivered],
    ["recon.diffReturn", data.return_not_credited],
    ["recon.diffMismatch", data.mismatches],
    ["recon.diffDuplicate", data.duplicate_redelivery],
  ];
  const diffTotal = diffRows.reduce((sum, [, n]) => sum + n, 0);

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("recon.cardTitle")}</h3>
          <p className="text-xs text-[#64748B] mt-1">
            {t("recon.cardSubtitle").replace("{n}", String(data.notes))}
          </p>
        </div>
        <button
          onClick={() => router.push(`/project/${projectId}/reconciliation`)}
          className="shrink-0 text-xs text-brand btn-press"
        >
          {t("recon.open")} →
        </button>
      </div>
      {diffTotal === 0 ? (
        <p className="mt-2 text-xs text-[#64748B]">{t("recon.diffEmpty")}</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {diffRows
            .filter(([, n]) => n > 0)
            .map(([key, n]) => (
              <span
                key={key}
                className="rounded bg-[#FEF2F2] px-2 py-0.5 text-[11px] text-[#B91C1C]"
              >
                {t(key)} {n}
              </span>
            ))}
        </div>
      )}
    </div>
  );
}

/** 本月发现：把交付包里的异常清单提到项目页，每月的重复、缺票、金额异常都在这里 */
function FindingsCard({
  findings,
  currency,
  projectId,
  t,
}: {
  findings: ProjectFindings;
  currency: string;
  projectId: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  const rows = findings.findings;
  const hasRecords = findings.recordCount > 0;

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("findings.title")}</h3>
          <span className="text-xs text-[#94A3B8]">{findings.month}</span>
        </div>
        <button
          onClick={() => router.push(`/pack?project=${projectId}&month=${findings.month}`)}
          className="text-xs text-brand shrink-0 btn-press"
        >
          {t("findings.openPack")} →
        </button>
      </div>

      {!hasRecords ? (
        <p className="text-xs text-[#64748B] mt-2 leading-relaxed">{t("findings.noRecords")}</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-[#64748B] mt-2 leading-relaxed">{t("findings.empty")}</p>
      ) : (
        <ul className="mt-2.5 space-y-2.5">
          {rows.map((f, i) => (
            <li key={`${f.code}-${i}`} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${severityDot(f.severity)}`} />
                  <span className="text-sm text-[#0F172A]">{findingLabel(f, t)}</span>
                </div>
                {f.code === "amount_outlier" && f.label && (
                  <p className="text-xs text-[#94A3B8] mt-0.5 pl-3">
                    {categoryLabel(f.label, t)} · {f.ratio}×
                  </p>
                )}
                {f.code === "duplicate_invoice_no" && f.label && (
                  <p className="text-xs text-[#94A3B8] mt-0.5 pl-3 truncate">{f.label}</p>
                )}
                {f.code === "duplicate_payment" && f.label && (
                  <p className="text-xs text-[#94A3B8] mt-0.5 pl-3 truncate">{f.label}</p>
                )}
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-medium text-[#0F172A]">{formatMoney(f.amount, currency)}</p>
                <p className="text-xs text-[#94A3B8]">
                  {f.count}
                  {t("findings.unit")}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {hasRecords && rows.length > 0 && (
        <p className="text-[11px] text-[#94A3B8] mt-3 leading-relaxed">{t("findings.footnote")}</p>
      )}
    </div>
  );
}

function severityDot(severity: Finding["severity"]): string {
  if (severity === "high") return "bg-[#DC2626]";
  if (severity === "medium") return "bg-[#D97706]";
  return "bg-[#94A3B8]";
}

function findingLabel(f: Finding, t: (key: string) => string): string {
  if (f.code === "duplicate_invoice_no") return t("findings.duplicate");
  if (f.code === "duplicate_payment") return t("findings.duplicatePayment");
  if (f.code === "missing_invoice") return t("findings.missingInvoice");
  if (f.code === "amount_outlier") return t("findings.outlier");
  return t("findings.missingDate");
}

/**
 * 待补票据：缺票支出按月份/供应商列出来。
 *
 * 这张卡回答的是「月底之前还要补哪几张票」，所以只给三件事：
 * 总数与总额、按月拆开的明细、一段可以直接转发给同事的提醒文案。
 */
function OutstandingCard({
  data,
  projectName,
  projectId,
  clientPath,
  currency,
  t,
}: {
  data: OutstandingInvoices;
  projectName: string;
  projectId: string;
  /** 客户免登录链接路径；有链接时优先发它，客户能直接看到还缺哪几笔 */
  clientPath: string | null;
  currency: string;
  t: (key: string) => string;
}) {
  const { locale } = useI18n();
  const { showToast } = useToast();
  const joiner = locale === "zh" ? "、" : ", ";
  const topMonths = data.months.slice(0, 3);
  const restMonths = data.months.length - topMonths.length;
  const hasAny = data.totalCount > 0 || data.pendingFiles.length > 0;

  async function handleCopy() {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const link = clientPath ? `${origin}${clientPath}` : `${origin}/upload?project=${projectId}`;
    const lines = [
      t("outstanding.copyTitle")
        .replace("{name}", projectName)
        .replace("{count}", String(data.totalCount))
        .replace("{amount}", formatMoney(data.totalAmount, currency)),
    ];

    for (const m of data.months) {
      const names = m.suppliers
        .slice(0, 5)
        .map((s) => s.name || t("outstanding.noMerchant"))
        .join(joiner);
      lines.push(
        t("outstanding.copyLine")
          .replace("{month}", m.month ?? t("outstanding.undated"))
          .replace("{count}", String(m.count))
          .replace("{amount}", formatMoney(m.amount, currency))
          .replace("{suppliers}", names)
      );
    }
    lines.push(t("outstanding.copyFooter").replace("{link}", link));

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast(t("outstanding.copied"), "success");
    } catch {
      showToast(t("pack.copyFailed"), "error");
    }
  }

  function suppliersOf(m: OutstandingMonth): string {
    const names = m.suppliers.slice(0, 3).map((s) => s.name || t("outstanding.noMerchant"));
    const more = m.suppliers.length - names.length;
    return names.join(joiner) + (more > 0 ? ` +${more}` : "");
  }

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t("outstanding.title")}</h3>
          {data.totalCount > 0 && (
            <p className="text-xs text-[#64748B] mt-1">
              {data.totalCount} {t("outstanding.unit")} ·{" "}
              <span className="font-medium text-[#0F172A]">
                {formatMoney(data.totalAmount, currency)}
              </span>
            </p>
          )}
        </div>
        {data.totalCount > 0 && (
          <button onClick={handleCopy} className="text-xs text-brand shrink-0 btn-press">
            {t("outstanding.copy")}
          </button>
        )}
      </div>

      {!hasAny ? (
        <p className="text-xs text-[#64748B] mt-2 leading-relaxed">{t("outstanding.empty")}</p>
      ) : (
        <>
          {topMonths.length > 0 && (
            <ul className="mt-2.5 space-y-2.5">
              {topMonths.map((m) => (
                <li key={m.month ?? "undated"}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm text-[#0F172A]">
                      {m.month ?? t("outstanding.undated")}
                    </span>
                    <span className="text-sm font-medium text-[#0F172A] shrink-0">
                      {formatMoney(m.amount, currency)}
                    </span>
                  </div>
                  <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
                    {m.count} {t("outstanding.unit")}
                    {suppliersOf(m) ? ` · ${suppliersOf(m)}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {restMonths > 0 && (
            <p className="text-xs text-[#94A3B8] mt-2">
              {t("outstanding.moreMonths").replace("{n}", String(restMonths))}
            </p>
          )}
          {data.truncated && (
            <p className="text-[11px] text-[#94A3B8] mt-1">{t("outstanding.truncated")}</p>
          )}

          {data.pendingFiles.length > 0 && (
            <div className="mt-3 rounded-lg bg-[#FEF3C7] px-3 py-2">
              <p className="text-xs text-[#92400E]">
                {t("outstanding.pendingFiles").replace("{n}", String(data.pendingFiles.length))}
              </p>
              <p className="text-[11px] text-[#B45309] mt-0.5 leading-relaxed">
                {t("outstanding.pendingFilesHint")}
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                {data.pendingFiles.slice(0, 3).map((f) => (
                  <span key={f.id} className="text-[11px] text-[#92400E]">
                    {f.createdAt.slice(0, 10)}
                    {f.viewUrl && (
                      <a
                        href={f.viewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand underline ml-1"
                      >
                        {t("outstanding.viewFile")}
                      </a>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** AI 经营分析入口 */
function AnalysisEntry({ projectId, t }: { projectId: string; t: (key: string) => string }) {
  const router = useRouter();
  return (
    <button
      onClick={() => router.push(`/analysis?project=${projectId}`)}
      className="w-full bg-gradient-to-r from-brand to-[#7C3AED] text-white rounded-xl p-3.5 text-left btn-press shadow-card animate-fade-in-up"
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
              <path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5 10.1 12 4.5 10l5.6-1.4z" />
            </svg>
            <span className="text-sm font-semibold">{t("project.aiAnalysis")}</span>
          </div>
          <p className="text-xs opacity-80 mt-0.5">{t("project.aiAnalysisDesc")}</p>
        </div>
        <span className="text-lg">→</span>
      </div>
    </button>
  );
}

/** 记录头部 — 计数 + 多选/筛选/报表 */
function RecordHeader({
  count,
  total,
  selectMode,
  hasActiveFilter,
  onToggleSelect,
  onToggleFilter,
  onViewReport,
  t,
}: {
  count: number;
  total: number;
  selectMode: boolean;
  hasActiveFilter: boolean;
  onToggleSelect: () => void;
  onToggleFilter: () => void;
  onViewReport: () => void;
  t: (key: string) => string;
}) {
  return (
    <div className="flex items-center justify-between animate-fade-in-up stagger-3">
      <h3 className="text-sm font-semibold text-[#0F172A]">
        {t("project.records")} ({count}{count < total ? `/${total}` : ""})
      </h3>
      <div className="flex items-center gap-2">
        <button
          onClick={onToggleSelect}
          className={`text-xs px-2 py-1 rounded-full btn-press ${selectMode ? "bg-brand text-white" : "text-brand"}`}
        >
          {selectMode ? t("common.cancel") : t("project.multiSelect")}
        </button>
        <button
          onClick={onToggleFilter}
          className={`text-xs px-2 py-1 rounded-full btn-press ${hasActiveFilter ? "bg-brand text-white" : "text-brand"}`}
        >
          {t("common.filter")}
        </button>
        <button
          onClick={onViewReport}
          className="text-xs text-brand btn-press"
        >
          {t("project.reportLink")}
        </button>
      </div>
    </div>
  );
}

/** 批量操作栏 */
function BatchActionBar({
  filteredCount,
  selectedCount,
  batchDeleting,
  onToggleSelectAll,
  onDeleteSelected,
  t,
}: {
  filteredCount: number;
  selectedCount: number;
  batchDeleting: boolean;
  onToggleSelectAll: () => void;
  onDeleteSelected: () => void;
  t: (key: string) => string;
}) {
  return (
    <div className="flex items-center gap-2 animate-fade-in-up">
      <button
        onClick={onToggleSelectAll}
        className="text-xs text-brand btn-press"
      >
        {selectedCount === filteredCount ? t("project.cancelSelectAll") : t("project.selectAll")}
      </button>
      <span className="text-xs text-[#64748B]">{t("project.selected")} {selectedCount}</span>
      {selectedCount > 0 && (
        <button
          onClick={onDeleteSelected}
          disabled={batchDeleting}
          className="ml-auto text-xs bg-[#DC2626] text-white px-3 py-1 rounded-full btn-press disabled:opacity-50"
        >
          {batchDeleting ? t("project.deleting") : `${t("common.delete")} (${selectedCount})`}
        </button>
      )}
    </div>
  );
}

/** 无匹配记录提示 */
function EmptyFiltered({ onClear, t }: { onClear: () => void; t: (key: string) => string }) {
  return (
    <div className="bg-white rounded-md p-6 shadow-card text-center animate-fade-in-up">
      <p className="text-sm text-[#64748B]">{t("project.noMatch")}</p>
      <button
        onClick={onClear}
        className="text-xs text-brand mt-2 btn-press"
      >
        {t("project.clearFilter")}
      </button>
    </div>
  );
}

/** 空记录提示 */
function EmptyRecords({ t }: { t: (key: string) => string }) {
  return (
    <div className="bg-white rounded-md p-8 shadow-card text-center animate-fade-in-up">
      <p className="text-4xl mb-3">📝</p>
      <p className="text-sm text-[#64748B]">{t("project.noRecords")}</p>
    </div>
  );
}

/** 重复标记的 tooltip：首次记录在哪个项目、何时、为什么判重 */
function duplicateTitle(r: Record, t: (key: string) => string): string | undefined {
  if (!r.isDuplicate) return undefined;
  const reason =
    r.duplicateMatch === "legacy_fingerprint"
      ? t("record.duplicateReason.legacy_fingerprint")
      : t("record.duplicateReason.dedupe_key");
  const source = t("record.duplicateSource")
    .replace("{project}", r.duplicateProjectName || "-")
    .replace("{date}", r.duplicateCreatedAt?.slice(0, 10) || "-")
    .replace("{reason}", reason);
  return t("record.duplicateHint").replace("{source}", source);
}

/** 桌面端记录表格：一屏能看十几条，比放大的手机卡片更合适 */
function RecordTable({
  records,
  projectId,
  deletingId,
  onDelete,
  onLoadMore,
  nextCursor,
  loadingMore,
  currency,
  t,
}: {
  records: Record[];
  projectId: string;
  deletingId: string | null;
  onDelete: (id: string) => void;
  onLoadMore: () => void;
  nextCursor: string | null;
  loadingMore: boolean;
  currency: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  const symbol = currencySymbolOf(currency);
  return (
    <div className="hidden lg:block">
      <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#64748B]">
              <th className="px-5 py-3 text-left font-medium">{t("project.date")}</th>
              <th className="px-5 py-3 text-left font-medium">{t("project.merchant")}</th>
              <th className="px-5 py-3 text-left font-medium">{t("project.category")}</th>
              <th className="px-5 py-3 text-right font-medium">{t("project.amount")}</th>
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {records.map((r) => {
              const cat = CATEGORIES.find((c) => c.code === r.categoryCode);
              return (
                <tr
                  key={r.id}
                  onClick={() => router.push(`/result?recordId=${r.id}&project=${projectId}`)}
                  className="group cursor-pointer border-b border-[#F1F5F9] transition-colors last:border-0 hover:bg-[#F8FAFC]"
                >
                  <td className="whitespace-nowrap px-5 py-3 text-[#475569]">{r.invoiceDate || "-"}</td>
                  <td className="max-w-[280px] px-5 py-3 font-medium text-[#0F172A]">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{r.merchantName || "-"}</span>
                      {r.isDuplicate && (
                        <span
                          title={duplicateTitle(r, t)}
                          className="shrink-0 rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-medium text-[#B91C1C]"
                        >
                          {t("record.duplicateBadge")}
                        </span>
                      )}
                      {r.invoiceStatus === "red" && (
                        <span className="shrink-0 rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-medium text-[#B91C1C]">
                          {t("red.badge")}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: cat?.color || "#64748B" }}
                      />
                      {categoryLabel(r.categoryCode, t)}
                    </span>
                  </td>
                  <td
                    className={`whitespace-nowrap px-5 py-3 text-right font-medium ${
                      r.direction === "income" ? "text-[#059669]" : "text-[#DC2626]"
                    }`}
                  >
                    {r.direction === "income" ? "+" : "-"}
                    {symbol}
                    {formatAmount(r.amount)}
                  </td>
                  <td className="w-12 pr-4 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(r.id);
                      }}
                      disabled={deletingId === r.id}
                      aria-label={t("common.delete")}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#CBD5E1] transition-colors hover:bg-[#FFF1F0] hover:text-[#DC2626] disabled:opacity-50"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                      </svg>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {nextCursor && (
        <button
          onClick={onLoadMore}
          disabled={loadingMore}
          className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-white py-2.5 text-sm text-[#475569] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50"
        >
          {loadingMore ? t("common.loading") : t("project.loadMore")}
        </button>
      )}
    </div>
  );
}

/** 可滑动的记录列表 */
function RecordList({
  records,
  swipedId,
  selectedIds,
  deletingId,
  selectMode,
  projectId,
  onSwipeStart,
  onSwipeEnd,
  onSelect,
  onDelete,
  onLoadMore,
  nextCursor,
  loadingMore,
  currency,
  t,
}: {
  records: Record[];
  swipedId: string | null;
  selectedIds: Set<string>;
  deletingId: string | null;
  selectMode: boolean;
  projectId: string;
  onSwipeStart: (id: string, e: React.TouchEvent) => void;
  onSwipeEnd: (e: React.TouchEvent) => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onLoadMore: () => void;
  nextCursor: string | null;
  loadingMore: boolean;
  currency: string;
  t: (key: string) => string;
}) {
  const router = useRouter();
  return (
    <div className="space-y-2">
      {records.map((r, i) => {
        const isOpen = swipedId === r.id;
        const isSelected = selectedIds.has(r.id);
        return (
          <div
            key={r.id}
            className={`stagger-${Math.min(i + 1, 6)} relative overflow-hidden`}
            onClick={() => {
              if (selectMode) {
                onSelect(r.id);
              } else if (swipedId) {
                // handled by individual row click
              }
            }}
            onTouchStart={(e) => { if (!selectMode) onSwipeStart(r.id, e); }}
            onTouchEnd={(e) => { if (!selectMode) onSwipeEnd(e); }}
          >
            <div
              className="flex transition-transform duration-200 ease-out"
              style={{ transform: isOpen && !selectMode ? "translateX(-72px)" : undefined }}
            >
              {selectMode && (
                <div className="flex items-center pr-2 shrink-0">
                  <div
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected ? "bg-brand border-brand" : "border-[#CBD5E1]"
                    }`}
                  >
                    {isSelected && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                </div>
              )}
              <div
                className="flex-1 min-w-0"
                onClick={() => { if (!isOpen) router.push(`/result?recordId=${r.id}&project=${projectId}`); }}
              >
                <RecordCard
                  {...r}
                  currency={currency}
                  duplicateLabel={r.isDuplicate ? t("record.duplicateBadge") : undefined}
                  duplicateTitle={duplicateTitle(r, t)}
                  redLabel={r.invoiceStatus === "red" ? t("red.badge") : undefined}
                />
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(r.id);
                }}
                disabled={deletingId === r.id}
                className="w-[72px] shrink-0 bg-[#DC2626] text-white text-xs flex items-center justify-center"
              >
                {deletingId === r.id ? "..." : t("common.delete")}
              </button>
            </div>
          </div>
        );
      })}

      {nextCursor && (
        <button
          onClick={onLoadMore}
          disabled={loadingMore}
          className="w-full bg-white text-[#475569] py-3 rounded-xl text-sm shadow-card btn-press disabled:opacity-50"
        >
          {loadingMore ? t("common.loading") : t("project.loadMore")}
        </button>
      )}
    </div>
  );
}
