/**
 * 会计端的两个纯计算：QuickBooks CSV 与客户列表排序。
 *
 * 放在这里而不是路由里，是因为这两件事都容易悄悄出错，而错了没有报错：
 * 支出写成正数，QBO 会把一笔采购记成收入；描述超长被 QBO 截断，
 * 会计就对不上是哪张票。所以拆成纯函数，用单测钉住。
 */

import type { PackRecord } from "./pack";
import { csvCell, dateOf, toCents } from "./pack";

/** 会计工作台里的一个项目。金额与笔数是选定月份的口径 */
export interface AccountantProject {
  id: string;
  name: string;
  currency: string;
  /** 该项目最近一个有数据的月份，空表示还没有任何带日期的票据 */
  latest_month: string | null;
  record_count: number;
  expense_total: number;
  has_share: boolean;
  share_path: string | null;
  /** 只用于排序：同一客户内按项目创建时间升序，不对外暴露 */
  created_at?: string;
}

export interface AccountantClient {
  user_id: string;
  name: string;
  /** 已打码的邮箱，会计只需要认人 */
  email: string;
  joined_at: string;
  projects: AccountantProject[];
}

/**
 * 邮箱打码：首字符 + `***@域名`。
 *
 * 会计工作台只用来认人，不需要通讯录。没有邮箱（微信登录的账号）时回空串，
 * 由调用方退回昵称，不要把 null 拼进界面。
 */
export function maskEmail(email: string | null | undefined): string {
  const raw = (email ?? "").trim();
  const at = raw.lastIndexOf("@");
  if (at <= 0) return "";
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (!local || !domain) return "";
  return `${local.slice(0, 1)}***@${domain}`;
}

/** QBO 描述列的硬上限。超过会被截断或导入失败，这里先自己截 */
const DESCRIPTION_MAX = 100;

/**
 * QuickBooks 的描述：`商户 · 分类 · 发票号`，缺项跳过。
 *
 * 分类优先取二级（更具体），没有就用一级。发票号放最后：
 * 会计在银行流水里扫一列时，先认商户，再认科目，最后才核对票号。
 */
export function describeRecord(
  r: Pick<PackRecord, "merchant_name" | "category_l1" | "category_l2" | "invoice_no">
): string {
  const parts = [
    (r.merchant_name ?? "").trim(),
    (r.category_l2 ?? "").trim() || (r.category_l1 ?? "").trim(),
    (r.invoice_no ?? "").trim(),
  ].filter((p) => p.length > 0);

  const text = parts.join(" · ");
  return text.length > DESCRIPTION_MAX ? text.slice(0, DESCRIPTION_MAX) : text;
}

export interface QbCsvOptions {
  /**
   * 额外输出 Vendor / Class / Account 三列。
   * QuickBooks Desktop 与 Xero 的导入模板认这几列；QBO 的银行导入只认三列，
   * 多一列就要会计手工映射，所以默认不开。
   */
  full?: boolean;
}

/**
 * QuickBooks 银行流水 CSV。
 *
 * 三列就够：Date / Description / Amount。支出写负数、收入写正数——
 * 这是银行流水的惯例，也是 QBO 判断方向的唯一依据，写反了整批数据都要重录。
 *
 * 没有日期的记录跳过：QBO 会拒绝空日期行，整份文件导入失败比少一行更糟。
 * 返回的是不带 BOM 的行数组，BOM 由路由统一加（与交付包 CSV 一致）。
 */
export function qbCsvRows(records: PackRecord[], options: QbCsvOptions = {}): string[] {
  const header = options.full
    ? ["Date", "Description", "Amount", "Vendor", "Class", "Account"]
    : ["Date", "Description", "Amount"];

  const rows = records
    .filter((r) => dateOf(r).length > 0)
    .sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || a.id.localeCompare(b.id));

  const lines = [header.join(",")];
  for (const r of rows) {
    const cents = toCents(r.amount);
    // 金额为 0 时不写 -0.00：QBO 能接受，但会计会以为是脏数据
    const signed = cents === 0 ? 0 : r.direction === "income" ? cents : -cents;
    const cells = [csvCell(dateOf(r)), csvCell(describeRecord(r)), csvCell((signed / 100).toFixed(2))];

    if (options.full) {
      cells.push(
        csvCell((r.merchant_name ?? "").trim()),
        csvCell((r.category_l1 ?? "").trim()),
        csvCell((r.category_l2 ?? "").trim())
      );
    }
    lines.push(cells.join(","));
  }
  return lines;
}

/**
 * 客户列表排序：最近有数据的排前面，没有数据的排最后。
 *
 * 会计每个月打开一次工作台，第一眼该看到的是「这个月有账可结的客户」，
 * 而不是按注册时间排的一长串。同月并列时按加入时间升序，顺序稳定，
 * 不会因为刷新导致卡片位置乱跳。
 */
export function sortClients(clients: AccountantClient[]): AccountantClient[] {
  const latestOf = (c: AccountantClient): string =>
    c.projects.reduce<string>((max, p) => (p.latest_month && p.latest_month > max ? p.latest_month : max), "");

  return clients
    .map((c) => ({
      ...c,
      projects: [...c.projects].sort((a, b) =>
        (a.created_at ?? "").localeCompare(b.created_at ?? "")
      ),
    }))
    .sort((a, b) => {
      const la = latestOf(a);
      const lb = latestOf(b);
      // 空串在降序里自然落到末尾
      if (la !== lb) return lb.localeCompare(la);
      return a.joined_at.localeCompare(b.joined_at);
    });
}
