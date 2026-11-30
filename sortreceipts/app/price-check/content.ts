/**
 * 免费比价页的文案。
 *
 * 只有中英文：工具页面向两个主要市场，其余语言先落到英文页。
 * 这里不放业务逻辑，模板占位符统一用 `{name}`，由 `fill()` 替换。
 */

export type ToolLocale = "en" | "zh";

export interface ToolCopy {
  toolName: string;
  home: string;
  signIn: string;
  startFree: string;
  badge: string;
  title: string;
  subtitle: string;
  trustNoAccount: string;
  trustFree: string;
  trustPrivacy: string;
  uploadTitle: string;
  uploadSub: string;
  previous: string;
  previousHint: string;
  current: string;
  currentHint: string;
  choose: string;
  change: string;
  fileHint: string;
  turnstileMissing: string;
  missingFiles: string;
  wrongType: string;
  tooLarge: string;
  requestFailed: string;
  timeout: string;
  submit: string;
  submitting: string;
  progress: [string, string, string, string];
  progressElapsed: string;
  resultEyebrow: string;
  resultTitle: string;
  resultTitleNone: string;
  resultSub: string;
  resultSupplier: string;
  statMatched: string;
  statUp: string;
  statDown: string;
  statUnchanged: string;
  tabUp: string;
  tabDown: string;
  emptyUp: string;
  emptyDown: string;
  basisUnit: string;
  basisLine: string;
  unitChanged: string;
  perUnit: string;
  previousShort: string;
  currentShort: string;
  onlyNote: string;
  warningTitle: string;
  remaining: string;
  remainingZero: string;
  compareAgain: string;
  share: string;
  copied: string;
  ctaTitle: string;
  ctaSub: string;
  ctaButton: string;
  disclaimer: string;
  footerNote: string;
  guide: string;
  about: string;
  privacyLink: string;
  howSteps: [string, string, string];
}

export const COPY: Record<ToolLocale, ToolCopy> = {
  en: {
    toolName: "Supplier price check",
    home: "Home",
    signIn: "Sign in",
    startFree: "Start free",
    badge: "Free tool · No account needed",
    title: "Two supplier invoices. See what got more expensive.",
    subtitle:
      "Upload last month's bill and this month's bill from the same supplier. We match the line items and show you exactly which prices went up.",
    trustNoAccount: "No sign-up",
    trustFree: "Free to use",
    trustPrivacy: "Images deleted after scanning",
    uploadTitle: "Upload two bills",
    uploadSub: "Use the same supplier. The older bill goes on the left.",
    previous: "Previous bill",
    previousHint: "Earlier period",
    current: "Current bill",
    currentHint: "Later period",
    choose: "Choose a photo",
    change: "Change",
    fileHint: "JPG or PNG, up to 10MB each. Make sure the item rows and prices are readable.",
    turnstileMissing: "Please complete the human verification first.",
    missingFiles: "Please choose both bill images.",
    wrongType: "That file is not an image.",
    tooLarge: "Each image must be 10MB or smaller.",
    requestFailed: "The comparison failed. Please try again.",
    timeout: "The comparison took too long. Please try again in a moment.",
    submit: "Compare prices for free",
    submitting: "Scanning both bills…",
    progress: [
      "Uploading the images…",
      "Reading line items (usually 30–60 seconds)…",
      "Comparing item prices…",
      "Large bills take longer. Please keep this page open.",
    ],
    progressElapsed: "{n}s elapsed",
    resultEyebrow: "Price check result",
    resultTitle: "{n} items went up, averaging {pct}",
    resultTitleNone: "No price increases found",
    resultSub: "Compared {matched} items: {up} up, {down} down, {flat} unchanged.",
    resultSupplier: "Supplier",
    statMatched: "Items compared",
    statUp: "Up",
    statDown: "Down",
    statUnchanged: "Unchanged",
    tabUp: "Price increases ({n})",
    tabDown: "Price drops ({n})",
    emptyUp: "No price increases in these two bills.",
    emptyDown: "No price drops in these two bills.",
    basisUnit: "Compared by unit price",
    basisLine: "Compared by line total",
    unitChanged:
      "Unit changed from {from} to {to}. This may be a pack-size change, not a price rise.",
    perUnit: "/{unit}",
    previousShort: "Was",
    currentShort: "Now",
    onlyNote: "{n} items appeared in only one bill and were skipped.",
    warningTitle: "Check before you act",
    remaining: "{n} free checks left today",
    remainingZero: "You've used today's free checks. Please come back tomorrow.",
    compareAgain: "Compare another pair",
    share: "Copy link to this tool",
    copied: "Link copied",
    ctaTitle: "Want this checked every week?",
    ctaSub:
      "Send supplier bills to SortReceipts. We record each item's price and email you when something goes up.",
    ctaButton: "Start free",
    disclaimer:
      "Results are AI-extracted and may contain errors. Always check against the original bills.",
    footerNote: "SortReceipts · Receipts and costs for small restaurants",
    guide: "Guide",
    about: "About",
    privacyLink: "Privacy",
    howSteps: ["Upload two bills", "AI reads each line", "See what went up"],
  },
  zh: {
    toolName: "供应商比价",
    home: "首页",
    signIn: "登录",
    startFree: "免费开始",
    badge: "免费工具 · 无需注册",
    title: "两张供应商账单，看清哪些货涨价了",
    subtitle: "上传同一家供应商的上次账单和本次账单，我们逐项匹配商品，把涨价最多的挑出来。",
    trustNoAccount: "不用注册",
    trustFree: "免费使用",
    trustPrivacy: "识别后即删图",
    uploadTitle: "上传两张账单",
    uploadSub: "请选同一家供应商，较早的一期放左边。",
    previous: "上次账单",
    previousHint: "较早的一期",
    current: "本次账单",
    currentHint: "较新的一期",
    choose: "选择照片",
    change: "更换",
    fileHint: "支持 JPG / PNG，单张不超过 10MB；请拍清楚商品行和金额。",
    turnstileMissing: "请先完成人机验证。",
    missingFiles: "请把两张账单都选上。",
    wrongType: "这个文件不是图片。",
    tooLarge: "单张图片不能超过 10MB。",
    requestFailed: "对比失败了，请重试。",
    timeout: "处理时间太长，请稍后再试。",
    submit: "免费对比涨价",
    submitting: "正在识别两张账单…",
    progress: [
      "正在上传图片…",
      "正在识别商品明细（通常 30–60 秒）…",
      "正在比对商品价格…",
      "账单行较多时会更久，请别关页面。",
    ],
    progressElapsed: "已用 {n} 秒",
    resultEyebrow: "比价结果",
    resultTitle: "有 {n} 项进货涨价，平均涨幅 {pct}",
    resultTitleNone: "这两张账单里没有发现涨价",
    resultSub: "共比对 {matched} 项商品：{up} 项涨价、{down} 项降价、{flat} 项基本持平。",
    resultSupplier: "供应商",
    statMatched: "参与比对",
    statUp: "涨价",
    statDown: "降价",
    statUnchanged: "基本持平",
    tabUp: "涨价 ({n})",
    tabDown: "降价 ({n})",
    emptyUp: "这两张账单里没有涨价项。",
    emptyDown: "这两张账单里没有降价项。",
    basisUnit: "按单价对比",
    basisLine: "按整行金额对比",
    unitChanged: "单位从 {from} 变成 {to}，可能是换包装，不一定是单纯涨价。",
    perUnit: "/{unit}",
    previousShort: "上次",
    currentShort: "本次",
    onlyNote: "{n} 项只在其中一张账单出现，未参与对比。",
    warningTitle: "先确认这几件事",
    remaining: "今天还可免费对比 {n} 次",
    remainingZero: "今天的免费次数已经用完，请明天再来。",
    compareAgain: "再对比两张",
    share: "复制本页链接",
    copied: "链接已复制",
    ctaTitle: "想每周自动看一次？",
    ctaSub: "把供应商账单发给票小助，系统会记录每项进价，涨价时在周一发邮件提醒你。",
    ctaButton: "免费开始记录",
    disclaimer: "结果为 AI 识别，金额与单位可能有误差，请以账单原件为准。",
    footerNote: "票小助 · 小餐饮的票据与成本工具",
    guide: "指南",
    about: "关于",
    privacyLink: "隐私政策",
    howSteps: ["上传两张账单", "AI 逐行识别", "看到涨跌明细"],
  },
};

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}

// ──────────────────────────────────────────── 接口响应

export interface PriceCheckItem {
  item_name: string;
  basis: "unit_price" | "line_amount";
  unit: string | null;
  previous_unit: string | null;
  current_unit: string | null;
  unit_changed: boolean;
  previous_quantity: number | null;
  current_quantity: number | null;
  previous_amount: number;
  current_amount: number;
  previous_price: number;
  current_price: number;
  change_amount: number;
  change_pct: number | null;
}

export interface PriceCheckBillInfo {
  supplier_name: string | null;
  period_start: string | null;
  period_end: string | null;
  total_amount: number | null;
}

export interface PriceCheckResponse {
  supplier_name: string | null;
  currency: string | null;
  previous: PriceCheckBillInfo;
  current: PriceCheckBillInfo;
  summary: {
    previous_items: number;
    current_items: number;
    matched: number;
    increased: number;
    decreased: number;
    unchanged: number;
    only_previous: number;
    only_current: number;
  };
  average_increase_pct: number | null;
  average_decrease_pct: number | null;
  increases: PriceCheckItem[];
  decreases: PriceCheckItem[];
  warnings: string[];
  remaining: number;
}
