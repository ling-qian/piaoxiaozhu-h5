"use client";

import { useI18n } from "@/lib/i18n";
import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CATEGORIES, CATEGORY_MAP, categoryLabel, resolveCategoryCode } from "@/lib/constants";
import { formatAmount } from "@/lib/utils";
import {
  getRecord,
  updateRecord,
  createManualRecord,
  releaseDuplicate,
  undoDuplicateRelease,
} from "@/lib/actions/record-actions";
import type {
  RecordLineView,
  LineCheckView,
  RedDetailView,
  CreditDetailView,
} from "@/lib/actions/record-actions";
import {
  cancelCreditExpectation,
  createCreditExpectation,
  getCreditCandidates,
  linkRedRecord,
  unlinkRedRecord,
  type CreditCandidateView,
} from "@/lib/actions/credit-actions";
import { getProjects } from "@/lib/actions/project-actions";
import { useToast } from "@/components/toast";
import { PageSpinner } from "@/components/spinner";
import PageHeader from "@/components/page-header";
import ConfidenceCard from "@/components/confidence-card";
import InvoiceDetailCard from "@/components/invoice-detail-card";

interface ProjectOption {
  id: string;
  name: string;
}

/** 结果页顶部的查重结论；releasedAt 非空表示用户已放行 */
interface DuplicateInfo {
  recordId: string | null;
  projectName: string | null;
  createdAt: string | null;
  match: string | null;
  releasedAt: string | null;
}

interface RecordData {
  id: string;
  direction: string;
  merchantName: string | null;
  amount: number;
  taxAmount: number | null;
  amountWithoutTax: number | null;
  taxRate: number | null;
  invoiceDate: string | null;
  invoiceType: string | null;
  invoiceNo: string | null;
  invoiceCode: string | null;
  checkCode: string | null;
  buyerName: string | null;
  buyerTaxNo: string | null;
  sellerTaxNo: string | null;
  items: string | null;
  categoryCode: string;
  categoryL1: string;
  categoryL2: string | null;
  confidence: number;
  rawText: string | null;
  imageUrl: string | null;
  invoiceStatus?: string;
  relatedMatch?: string | null;
  isDuplicate?: boolean;
  duplicateRecordId?: string | null;
  duplicateReleasedAt?: string | null;
  duplicateMatch?: string | null;
  duplicateProjectName?: string | null;
  duplicateCreatedAt?: string | null;
  lines?: RecordLineView[];
  lineCheck?: LineCheckView | null;
  red?: RedDetailView | null;
  credit?: CreditDetailView | null;
}

function toNum(v: unknown): number {
  return typeof v === "number" ? v : Number(v);
}

function ResultContent() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = searchParams.get("project") || "";
  const recordId = searchParams.get("recordId") || "";
  const isManual = searchParams.get("manual") === "1";
  const { showToast } = useToast();

  const [activeProjectId, setActiveProjectId] = useState(projectId);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  const [direction, setDirection] = useState<"out" | "income">("out");
  const [merchantName, setMerchantName] = useState("");
  const [amount, setAmount] = useState("");
  const [taxAmount, setTaxAmount] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [categoryCode, setCategoryCode] = useState("other");
  const [confidence, setConfidence] = useState(1.0);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!isManual && !!recordId);

  // 发票类型深度适配字段
  const [invoiceType, setInvoiceType] = useState<string | null>(null);
  const [invoiceNo, setInvoiceNo] = useState<string | null>(null);
  const [invoiceCode, setInvoiceCode] = useState<string | null>(null);
  const [checkCode, setCheckCode] = useState<string | null>(null);
  const [buyerName, setBuyerName] = useState<string | null>(null);
  const [buyerTaxNo, setBuyerTaxNo] = useState<string | null>(null);
  const [sellerTaxNo, setSellerTaxNo] = useState<string | null>(null);
  const [taxRate, setTaxRate] = useState<number | null>(null);
  const [amountWithoutTax, setAmountWithoutTax] = useState<number | null>(null);
  const [invoiceItems, setInvoiceItems] = useState<string | null>(null);

  // MED-6: 原图和OCR原文
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  const [lines, setLines] = useState<RecordLineView[]>([]);
  const [lineCheck, setLineCheck] = useState<LineCheckView | null>(null);
  const [invoiceStatus, setInvoiceStatus] = useState("normal");
  const [red, setRed] = useState<RedDetailView | null>(null);
  const [credit, setCredit] = useState<CreditDetailView | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateInfo | null>(null);
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const [showOriginalImage, setShowOriginalImage] = useState(false);

  useEffect(() => {
    if (!projectId) {
      getProjects().then((list) => {
        setProjects(list.map((p) => ({ id: p.id, name: p.name })));
        if (list.length > 0 && !activeProjectId) {
          setActiveProjectId(list[0].id);
        }
      });
    }
  }, [projectId, activeProjectId]);

  useEffect(() => {
    if (!isManual && recordId) {
      getRecord(recordId).then((record: RecordData | null) => {
        if (record) {
          setDirection(record.direction as "out" | "income");
          setMerchantName(record.merchantName || "");
          setAmount(toNum(record.amount).toString());
          setTaxAmount(record.taxAmount ? toNum(record.taxAmount).toString() : "");
          setInvoiceDate(record.invoiceDate || "");
          // 老记录的 category_code 可能是中文名，先解析成内置 code，
          // 否则分类选项里没有一项是选中的
          const code = record.categoryCode || record.categoryL1 || "";
          setCategoryCode(resolveCategoryCode(code) ?? code);
          setConfidence(record.confidence);
          setImageUrl(record.imageUrl);
          setRawText(record.rawText);
          // 发票类型深度适配字段
          setInvoiceType(record.invoiceType);
          setInvoiceNo(record.invoiceNo);
          setInvoiceCode(record.invoiceCode);
          setCheckCode(record.checkCode);
          setBuyerName(record.buyerName);
          setBuyerTaxNo(record.buyerTaxNo);
          setSellerTaxNo(record.sellerTaxNo);
          setTaxRate(record.taxRate);
          setAmountWithoutTax(record.amountWithoutTax ? toNum(record.amountWithoutTax) : null);
          setInvoiceItems(record.items);
          setLines(record.lines ?? []);
          setLineCheck(record.lineCheck ?? null);
          setInvoiceStatus(record.invoiceStatus ?? "normal");
          setRed(record.red ?? null);
          setCredit(record.credit ?? null);
          setDuplicate(
            record.isDuplicate || record.duplicateReleasedAt
              ? {
                  recordId: record.duplicateRecordId ?? null,
                  projectName: record.duplicateProjectName ?? null,
                  createdAt: record.duplicateCreatedAt ?? null,
                  match: record.duplicateMatch ?? null,
                  releasedAt: record.duplicateReleasedAt ?? null,
                }
              : null
          );
        }
        setLoading(false);
      });
    }
  }, [recordId, isManual]);

  const cat = CATEGORY_MAP[categoryCode];

  async function handleSave() {
    if (!activeProjectId) {
      showToast(t("result.selectProjectFirst"), "error");
      return;
    }
    if (!amount || parseFloat(amount) <= 0) {
      showToast(t("income.invalidAmount"), "error");
      return;
    }

    setSaving(true);
    try {
      if (isManual) {
        await createManualRecord(activeProjectId, {
          direction,
          merchantName,
          amount: parseFloat(amount),
          taxAmount: taxAmount ? parseFloat(taxAmount) : undefined,
          invoiceDate: invoiceDate || undefined,
          categoryCode,
          categoryL1: cat?.l1 || "其他",
          categoryL2: cat?.l2,
        });
      } else if (recordId) {
        await updateRecord(recordId, {
          direction,
          merchantName: merchantName || undefined,
          amount: parseFloat(amount),
          taxAmount: taxAmount ? parseFloat(taxAmount) : undefined,
          invoiceDate: invoiceDate || undefined,
          categoryCode,
          categoryL1: cat?.l1 || "其他",
          categoryL2: cat?.l2,
        });
      }
      showToast(t("result.saved"), "success");
      router.push(`/project/${activeProjectId}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t("result.saveFailed");
      showToast(message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleReleaseDuplicate() {
    if (!recordId || duplicateBusy) return;
    setDuplicateBusy(true);
    const ok = await releaseDuplicate(recordId, activeProjectId);
    setDuplicateBusy(false);
    if (!ok) {
      showToast(t("duplicate.releaseFailed"), "error");
      return;
    }
    setDuplicate((prev) =>
      prev ? { ...prev, releasedAt: new Date().toISOString() } : prev
    );
    showToast(t("duplicate.released"), "success");
    router.refresh();
  }

  async function handleUndoDuplicate() {
    if (!recordId || duplicateBusy) return;
    setDuplicateBusy(true);
    const ok = await undoDuplicateRelease(recordId, activeProjectId);
    setDuplicateBusy(false);
    if (!ok) {
      showToast(t("duplicate.undoFailed"), "error");
      return;
    }
    setDuplicate((prev) => (prev ? { ...prev, releasedAt: null } : prev));
    showToast(t("duplicate.undone"), "success");
    router.refresh();
  }

  if (loading) {
    return <PageSpinner text={t("result.loadingRecord")} />;
  }

  return (
    <div className="pb-24">
      <PageHeader
        title={isManual ? t("result.manualEntry") : t("result.recognitionResult")}
        showBack
        onBack={() => router.back()}
      />

      <div className="px-4 pt-1 space-y-4 lg:mx-auto lg:max-w-3xl lg:px-10 lg:pt-6">
        {/* 项目选择 */}
        {!projectId && projects.length > 0 && (
          <ProjectSelector
            projects={projects}
            value={activeProjectId}
            onChange={setActiveProjectId}
          />
        )}
        {!projectId && projects.length === 0 && (
          <EmptyProjects redirect={() => router.push("/")} />
        )}

        {/* 原始票据图片 */}
        {imageUrl && (
          <OriginalImage image={imageUrl} />
        )}

        {/* 置信度卡片 — 仅非手动录入时展示 */}
        {!isManual && recordId && (
          <ConfidenceCard confidence={confidence} rawText={rawText} />
        )}

        {/* 查重结论：人工放行后仍保留记录，可随时撤销 */}
        {!isManual && recordId && duplicate && (
          <DuplicateCard
            duplicate={duplicate}
            busy={duplicateBusy}
            onRelease={handleReleaseDuplicate}
            onUndo={handleUndoDuplicate}
            onOpenOriginal={() => {
              if (!duplicate.recordId) return;
              router.push(
                `/result?recordId=${duplicate.recordId}&project=${activeProjectId}`
              );
            }}
          />
        )}

        {/* 表单 */}
        <RecordForm
          direction={direction}
          setDirection={setDirection}
          merchantName={merchantName}
          setMerchantName={setMerchantName}
          amount={amount}
          setAmount={setAmount}
          taxAmount={taxAmount}
          setTaxAmount={setTaxAmount}
          invoiceDate={invoiceDate}
          setInvoiceDate={setInvoiceDate}
          categoryCode={categoryCode}
          setCategoryCode={setCategoryCode}
        />

        {/* 发票详情卡片 */}
        {invoiceType && !isManual && (
          <InvoiceDetailCard
            invoiceType={invoiceType}
            invoiceNo={invoiceNo}
            invoiceCode={invoiceCode}
            checkCode={checkCode}
            taxRate={taxRate}
            amountWithoutTax={amountWithoutTax}
            buyerName={buyerName}
            buyerTaxNo={buyerTaxNo}
            sellerTaxNo={sellerTaxNo}
            invoiceItems={invoiceItems}
          />
        )}

        {/* PDF 发票的商品明细：只读，供价格历史与核对 */}
        {lines.length > 0 && <LineItemsCard lines={lines} check={lineCheck} />}

        {/* 红票关联与待收提醒 */}
        {!isManual && recordId && (
          <RedCreditCard
            recordId={recordId}
            invoiceStatus={invoiceStatus}
            red={red}
            credit={credit}
            amount={Math.abs(toNum(amount) || 0)}
            onRedChange={setRed}
            onCreditChange={setCredit}
          />
        )}

        {/* 固定底部保存按钮：桌面让出侧边栏的位置，按钮与页面内容同宽 */}
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-[#E2E8F0] p-4 z-40 lg:left-[260px] lg:px-10" style={{ paddingBottom: "calc(16px + var(--safe-bottom))" }}>
          <div className="lg:mx-auto lg:max-w-3xl">
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full bg-brand text-white py-3 rounded-xl font-medium disabled:opacity-50 btn-press"
          >
            {saving ? t("common.saving") : t("common.save")}
          </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 项目选择器 */
function ProjectSelector({
  projects,
  value,
  onChange,
}: {
  projects: ProjectOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="bg-white rounded-md p-4 shadow-card animate-fade-in-up">
      <label className="block text-sm text-[#475569] mb-2">{t("result.selectProject")}</label>
      <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
        {projects.map((p) => (
          <button
            key={p.id}
            onClick={() => onChange(p.id)}
            className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
              value === p.id ? "bg-brand text-white" : "bg-gray-100 text-[#475569] hover:bg-gray-200"
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 无项目提示 */
function EmptyProjects({ redirect }: { redirect: () => void }) {
  const { t } = useI18n();
  return (
    <div className="bg-white rounded-md p-4 shadow-card animate-fade-in-up text-center">
      <p className="text-sm text-[#64748B]">{t("result.noProjects")}</p>
      <button
        onClick={redirect}
        className="text-sm text-brand mt-2 btn-press"
      >
        {t("result.goCreate")} →
      </button>
    </div>
  );
}

/** 原始票据图片折叠展示 */
function OriginalImage({ image }: { image: string }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div className="bg-white rounded-md shadow-card animate-fade-in-up overflow-hidden">
      <button
        onClick={() => setShow(!show)}
        className="w-full flex items-center justify-between p-4"
      >
        <span className="text-sm text-[#475569]">{t("result.originalInvoice")}</span>
        <span className="text-xs text-brand">
          {show ? `${t("common.collapse")} ▲` : `${t("common.expand")} ▼`}
        </span>
      </button>
      {show && (
        <div className="px-4 pb-4">
          <img
            src={image}
            alt={t("result.originalInvoice")}
            className="w-full rounded-lg border border-[#E2E8F0]"
          />
        </div>
      )}
    </div>
  );
}

/** 编辑表单 — 方向切换 + 字段输入 + 分类选择 */
function RecordForm({
  direction, setDirection,
  merchantName, setMerchantName,
  amount, setAmount,
  taxAmount, setTaxAmount,
  invoiceDate, setInvoiceDate,
  categoryCode, setCategoryCode,
}: {
  direction: "out" | "income";
  setDirection: (d: "out" | "income") => void;
  merchantName: string;
  setMerchantName: (v: string) => void;
  amount: string;
  setAmount: (v: string) => void;
  taxAmount: string;
  setTaxAmount: (v: string) => void;
  invoiceDate: string;
  setInvoiceDate: (v: string) => void;
  categoryCode: string;
  setCategoryCode: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="bg-white rounded-md p-4 shadow-card space-y-4 animate-fade-in-up stagger-1">
      <div className="flex items-center gap-4">
        <DirectionButton
          label={t("common.expense")}
          direction="out"
          active={direction === "out"}
          onClick={() => setDirection("out")}
        />
        <DirectionButton
          label={t("common.income")}
          direction="income"
          active={direction === "income"}
          onClick={() => setDirection("income")}
        />
      </div>

      <div>
        <label className="block text-sm text-[#475569] mb-1">{t("result.merchantName")}</label>
        <input
          type="text"
          value={merchantName}
          onChange={(e) => setMerchantName(e.target.value)}
          className="w-full border border-[#E2E8F0] rounded-lg px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
          placeholder={t("result.merchantPlaceholder")}
          autoComplete="off"
        />
      </div>

      <div>
        <label className="block text-sm text-[#475569] mb-1">
          {t("result.amountYuan")}
        </label>
        <input
          type="number"
          step="0.01"
          min="0"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full border border-[#E2E8F0] rounded-lg px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
          placeholder="0.00"
        />
      </div>

      <div>
        <label className="block text-sm text-[#475569] mb-1">
          {t("result.taxYuan")}
        </label>
        <input
          type="number"
          step="0.01"
          min="0"
          inputMode="decimal"
          value={taxAmount}
          onChange={(e) => setTaxAmount(e.target.value)}
          className="w-full border border-[#E2E8F0] rounded-lg px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
          placeholder={t("result.taxOptional")}
        />
      </div>

      <div>
        <label className="block text-sm text-[#475569] mb-1">{t("result.date")}</label>
        <input
          type="date"
          value={invoiceDate}
          onChange={(e) => setInvoiceDate(e.target.value)}
          className="w-full border border-[#E2E8F0] rounded-lg px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-sm text-[#475569] mb-2">{t("result.category")}</label>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.code}
              onClick={() => setCategoryCode(cat.code)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-200 btn-press ${
                categoryCode === cat.code
                  ? "text-white scale-105"
                  : "bg-gray-100 text-[#475569]"
              }`}
              style={
                categoryCode === cat.code
                  ? { backgroundColor: cat.color }
                  : undefined
              }
            >
              {categoryLabel(cat.code, t)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 收支切换按钮。
 *
 * 配色按 direction 判断，不拿 label 比较——label 是显示文案，
 * 一旦翻译成英文，"支出" 的比较就永远不成立，两个按钮会变成同一个颜色。
 */
function DirectionButton({
  label,
  direction,
  active,
  onClick,
}: {
  label: string;
  direction: "out" | "income";
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 btn-press ${
        active
          ? direction === "out"
            ? "bg-error/10 text-error border border-error/30"
            : "bg-success/10 text-success border border-success/30"
          : "bg-gray-50 text-[#64748B] border border-transparent"
      }`}
    >
      {label}
    </button>
  );
}

/** PDF 发票的商品明细：只读，供核对与价格历史使用 */
function LineItemsCard({
  lines,
  check,
}: {
  lines: RecordLineView[];
  check: LineCheckView | null;
}) {
  const { t } = useI18n();
  const typeKey: { [key: string]: string } = {
    item: "lines.type.item",
    freight: "lines.type.freight",
    discount: "lines.type.discount",
    deposit: "lines.type.deposit",
    fee: "lines.type.fee",
  };

  return (
    <div className="bg-white rounded-md p-4 shadow-card animate-fade-in-up">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-[#0F172A]">{t("lines.title")}</h3>
        <span className="text-xs text-[#94A3B8]">
          {t("lines.count").replace("{n}", String(lines.length))}
        </span>
      </div>

      <div className="mt-2 divide-y divide-[#F1F5F9]">
        {lines.map((line) => (
          <div key={line.id} className="flex items-start gap-2 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[#0F172A]">{line.item_name || "-"}</p>
              <p className="mt-0.5 text-[#94A3B8]">
                {line.quantity !== null
                  ? `${formatAmount(line.quantity)} ${line.unit ?? ""} × ${
                      line.unit_price !== null ? formatAmount(line.unit_price) : "-"
                    }`
                  : ""}
                {line.line_type !== "item"
                  ? `${line.quantity !== null ? " · " : ""}${t(typeKey[line.line_type] ?? "lines.type.fee")}`
                  : ""}
              </p>
            </div>
            <span className="shrink-0 text-[#0F172A]">{formatAmount(line.amount)}</span>
          </div>
        ))}
      </div>

      {check && !check.ok && check.total !== null && (
        <p className="mt-2 rounded-lg bg-[#FEF3C7] px-3 py-2 text-[11px] leading-relaxed text-[#92400E]">
          {t("lines.mismatch")
            .replace("{sum}", formatAmount(check.sum))
            .replace("{total}", formatAmount(check.total))
            .replace("{diff}", formatAmount(check.diff ?? 0))}
        </p>
      )}
    </div>
  );
}

/**
 * 红票关联与待收提醒。
 *
 * 红票：显示原票或让人工选择；蓝票：可标记「已申请红票」并跟踪逾期。
 */
function RedCreditCard({
  recordId,
  invoiceStatus,
  red,
  credit,
  amount,
  onRedChange,
  onCreditChange,
}: {
  recordId: string;
  invoiceStatus: string;
  red: RedDetailView | null;
  credit: CreditDetailView | null;
  amount: number;
  onRedChange: (value: RedDetailView | null) => void;
  onCreditChange: (value: CreditDetailView | null) => void;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const isRed = invoiceStatus === "red";

  const [candidates, setCandidates] = useState<CreditCandidateView[]>([]);
  const [showCandidates, setShowCandidates] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [expectedAmount, setExpectedAmount] = useState(amount > 0 ? String(amount) : "");
  const [expectedDate, setExpectedDate] = useState("");

  async function loadCandidates(q?: string) {
    setLoading(true);
    const list = await getCreditCandidates(recordId, q);
    setCandidates(list);
    setLoading(false);
  }

  async function openCandidates() {
    setShowCandidates(true);
    await loadCandidates();
  }

  async function handleLink(candidate: CreditCandidateView) {
    setBusy(true);
    const ok = await linkRedRecord(recordId, candidate.id);
    setBusy(false);
    if (!ok) {
      showToast(t("red.linkFailed"), "error");
      return;
    }
    onRedChange({
      related_record_id: candidate.id,
      related_match: "manual",
      related_project_id: candidate.projectId,
      related_merchant_name: candidate.merchantName,
      related_invoice_date: candidate.invoiceDate,
      related_amount: candidate.amount,
    });
    setShowCandidates(false);
  }

  async function handleUnlink() {
    setBusy(true);
    const ok = await unlinkRedRecord(recordId);
    setBusy(false);
    if (!ok) {
      showToast(t("red.unlinkFailed"), "error");
      return;
    }
    onRedChange(null);
  }

  async function handleCreateExpectation() {
    setBusy(true);
    const created = await createCreditExpectation(recordId, {
      expectedAmount: expectedAmount ? Number(expectedAmount) : null,
      expectedDate: expectedDate || null,
    });
    setBusy(false);
    if (!created) {
      showToast(t("credit.createFailed"), "error");
      return;
    }
    onCreditChange({
      expectation_id: created.id,
      expected_amount: created.expectedAmount,
      expected_date: created.expectedDate,
      status: "open",
      note: null,
      received_amount: 0,
      linked: [],
    });
    setShowForm(false);
  }

  async function handleCancelExpectation() {
    if (!credit) return;
    setBusy(true);
    const ok = await cancelCreditExpectation(credit.expectation_id);
    setBusy(false);
    if (!ok) {
      showToast(t("credit.cancelFailed"), "error");
      return;
    }
    onCreditChange(null);
  }

  // 普通蓝票且没有提醒、也没在填表单：只留一个轻量入口
  if (!isRed && !credit && !showForm) {
    return (
      <button
        onClick={() => setShowForm(true)}
        className="w-full rounded-md border border-dashed border-[#CBD5E1] bg-white py-2.5 text-xs text-[#64748B] btn-press"
      >
        {t("credit.mark")}
      </button>
    );
  }

  if (!isRed && !credit && showForm) {
    return (
      <div className="bg-white rounded-md p-4 shadow-card animate-fade-in-up">
        <h3 className="text-sm font-semibold text-[#0F172A]">{t("credit.title")}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-xs text-[#64748B]">
            {t("credit.expectedAmount")}
            <input
              type="number"
              inputMode="decimal"
              value={expectedAmount}
              onChange={(e) => setExpectedAmount(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-sm"
            />
          </label>
          <label className="text-xs text-[#64748B]">
            {t("credit.expectedDate")}
            <input
              type="date"
              value={expectedDate}
              onChange={(e) => setExpectedDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-sm"
            />
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button
            onClick={handleCreateExpectation}
            disabled={busy}
            className="flex-1 rounded-lg bg-brand py-2 text-sm text-white btn-press disabled:opacity-50"
          >
            {t("common.save")}
          </button>
          <button
            onClick={() => setShowForm(false)}
            disabled={busy}
            className="flex-1 rounded-lg bg-[#F1F5F9] py-2 text-sm text-[#475569] btn-press disabled:opacity-50"
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-md p-4 shadow-card animate-fade-in-up">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-[#0F172A]">
          {isRed ? t("red.title") : t("credit.title")}
        </h3>
        {isRed && (
          <span className="rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-medium text-[#B91C1C]">
            {t("red.badge")}
          </span>
        )}
        {!isRed && credit && (
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              credit.status === "received"
                ? "bg-[#ECFDF5] text-[#047857]"
                : "bg-[#FFFBEB] text-[#B45309]"
            }`}
          >
            {credit.status === "received" ? t("credit.received") : t("credit.open")}
          </span>
        )}
      </div>

      {isRed &&
        (red ? (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-[#475569]">
              {t("red.original")
                .replace("{merchant}", red.related_merchant_name || "-")
                .replace("{date}", red.related_invoice_date || "-")
                .replace("{amount}", formatAmount(Number(red.related_amount ?? 0)))}
            </p>
            <p className="text-[11px] text-[#94A3B8]">
              {red.related_match === "auto_amount"
                ? t("red.match.auto_amount")
                : red.related_match === "auto_key"
                  ? t("red.match.auto_key")
                  : t("red.match.manual")}
            </p>
            <button
              onClick={handleUnlink}
              disabled={busy}
              className="text-xs text-[#B91C1C] btn-press disabled:opacity-50"
            >
              {t("red.unlink")}
            </button>
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-[#92400E]">{t("red.unmatched")}</p>
            {!showCandidates ? (
              <button onClick={openCandidates} className="text-xs text-brand btn-press">
                {t("red.link")}
              </button>
            ) : (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder={t("red.searchPlaceholder")}
                    className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
                  />
                  <button
                    onClick={() => loadCandidates(keyword)}
                    disabled={loading}
                    className="rounded-lg bg-[#F1F5F9] px-3 text-xs text-[#475569] btn-press disabled:opacity-50"
                  >
                    {t("common.search")}
                  </button>
                </div>
                {loading ? (
                  <p className="text-xs text-[#94A3B8]">{t("common.loading")}</p>
                ) : candidates.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">{t("red.noCandidates")}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {candidates.map((c) => (
                      <li key={c.id}>
                        <button
                          onClick={() => handleLink(c)}
                          disabled={busy}
                          className="w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-left text-xs hover:bg-[#F8FAFC] disabled:opacity-50"
                        >
                          <span className="font-medium text-[#0F172A]">
                            {c.merchantName || "-"}
                          </span>
                          <span className="ml-2 text-[#64748B]">
                            {c.invoiceDate || "-"} · {formatAmount(c.amount)}
                          </span>
                          <span className="block text-[10px] text-[#94A3B8]">
                            {c.projectName}
                            {c.invoiceNo ? ` · ${c.invoiceNo}` : ""}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ))}

      {!isRed && credit && (
        <div className="mt-2 space-y-1.5">
          <p className="text-xs text-[#475569]">
            {t("credit.expectedAmount")}:{" "}
            {credit.expected_amount === null ? "-" : formatAmount(credit.expected_amount)}
            {credit.expected_date ? ` · ${credit.expected_date}` : ""}
          </p>
          <p className="text-[11px] text-[#94A3B8]">
            {t("credit.receivedAmount").replace(
              "{amount}",
              formatAmount(credit.received_amount)
            )}
          </p>
          {credit.linked.length > 0 && (
            <ul className="space-y-0.5">
              {credit.linked.map((r) => (
                <li key={r.id} className="text-[11px] text-[#64748B]">
                  {r.invoice_date || "-"} · {formatAmount(Math.abs(Number(r.amount ?? 0)))}
                </li>
              ))}
            </ul>
          )}
          {credit.status === "open" && (
            <button
              onClick={handleCancelExpectation}
              disabled={busy}
              className="text-xs text-[#94A3B8] btn-press disabled:opacity-50"
            >
              {t("credit.cancel")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 查重结论卡片。
 *
 * 放行不是删除：两张票都保留在账里，只是不再出现在重复提醒、复核队列与异常清单。
 * 放行绑定当前票号+日期+金额；之后改这三项会重新判重。
 */
function DuplicateCard({
  duplicate,
  busy,
  onRelease,
  onUndo,
  onOpenOriginal,
}: {
  duplicate: DuplicateInfo;
  busy: boolean;
  onRelease: () => void;
  onUndo: () => void;
  onOpenOriginal: () => void;
}) {
  const { t } = useI18n();
  const released = Boolean(duplicate.releasedAt);
  const reason =
    duplicate.match === "legacy_fingerprint"
      ? t("record.duplicateReason.legacy_fingerprint")
      : t("record.duplicateReason.dedupe_key");
  const source = t("record.duplicateSource")
    .replace("{project}", duplicate.projectName || "-")
    .replace("{date}", duplicate.createdAt?.slice(0, 10) || "-")
    .replace("{reason}", reason);

  return (
    <div className={`rounded-md p-4 shadow-card ${released ? "bg-[#F0FDF4]" : "bg-[#FEF2F2]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            className={`text-sm font-semibold ${released ? "text-[#047857]" : "text-[#B91C1C]"}`}
          >
            {released ? t("duplicate.releasedTitle") : t("duplicate.title")}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#475569]">
            {released
              ? t("duplicate.releasedHint")
              : t("duplicate.subtitle").replace("{source}", source)}
          </p>
        </div>
        {duplicate.recordId && (
          <button onClick={onOpenOriginal} className="shrink-0 text-xs text-brand btn-press">
            {t("duplicate.viewOriginal")}
          </button>
        )}
      </div>
      <div className="mt-3 flex justify-end">
        {released ? (
          <button
            onClick={onUndo}
            disabled={busy}
            className="rounded-lg border border-[#A7F3D0] bg-white px-3 py-1.5 text-xs text-[#047857] btn-press disabled:opacity-50"
          >
            {t("duplicate.undo")}
          </button>
        ) : (
          <button
            onClick={onRelease}
            disabled={busy}
            className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white btn-press disabled:opacity-50"
          >
            {busy ? t("duplicate.releasing") : t("duplicate.release")}
          </button>
        )}
      </div>
    </div>
  );
}

export default function ResultPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <ResultContent />
    </Suspense>
  );
}
