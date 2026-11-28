"use server";

/**
 * 会计工作台的数据操作。
 *
 * 全部只读：这里没有、也不该有修改客户数据的动作。客户列表与交付包都由
 * 后端按 referrals.partner_code 判定归属，前端传的 userId 只是查询条件。
 *
 * 错误不抛给页面：server action 抛出的异常在生产环境会被 Next 换成一句
 * 通用文案，页面就拿不到「还没绑定」和「网络挂了」的区别。所以统一返回
 * 结果对象，由组件决定展示绑定表单还是错误提示。
 */

import { ApiError, apiFetch, apiFetchText } from "@/lib/api";
import { auth } from "@/lib/auth";
import type { PackResult } from "./pack-actions";

export interface AccountantProject {
  id: string;
  name: string;
  currency: string;
  /** 最近一个有数据的月份；空表示还没有带日期的票据 */
  latest_month: string | null;
  /** 选定月份内的笔数与支出合计 */
  record_count: number;
  expense_total: number;
  has_share: boolean;
  share_path: string | null;
}

export interface AccountantClient {
  user_id: string;
  name: string;
  /** 后端已打码，例如 a***@example.com */
  email: string;
  joined_at: string;
  projects: AccountantProject[];
}

export interface ClientsViewModel {
  partner: { code: string; name: string };
  month: string;
  clients: AccountantClient[];
}

export type ClientsResult =
  | { ok: true; view: ClientsViewModel }
  | { ok: false; needBind: boolean; error: string };

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

function messageOf(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "请求失败，请稍后重试";
}

async function requireUser(): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("未登录");
}

/** 客户列表。403 说明账号还没认领邀请码，页面据此显示绑定表单 */
export async function getClients(month: string): Promise<ClientsResult> {
  try {
    await requireUser();
    const view = await apiFetch<ClientsViewModel>(
      `/api/accountant/clients?month=${encodeURIComponent(month)}`
    );
    return { ok: true, view };
  } catch (e) {
    return {
      ok: false,
      needBind: e instanceof ApiError && e.status === 403,
      error: messageOf(e),
    };
  }
}

/** 认领邀请码。已绑定到自己的账号重复调用是幂等的 */
export async function claimPartner(
  code: string
): Promise<ActionResult<{ code: string; name: string }>> {
  try {
    await requireUser();
    const data = await apiFetch<{ code: string; name: string; claimed: boolean }>(
      "/api/partner/claim",
      { method: "POST", body: { code } }
    );
    return { ok: true, data: { code: data.code, name: data.name } };
  } catch (e) {
    return { ok: false, error: messageOf(e) };
  }
}

export async function getClientPack(
  userId: string,
  month: string,
  projectId?: string
): Promise<ActionResult<PackResult>> {
  try {
    await requireUser();
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    if (projectId) query.set("project", projectId);
    const data = await apiFetch<PackResult>(
      `/api/accountant/clients/${encodeURIComponent(userId)}/pack?${query.toString()}`
    );
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: messageOf(e) };
  }
}

export async function getClientCsv(
  userId: string,
  month: string,
  projectId?: string
): Promise<ActionResult<string>> {
  try {
    await requireUser();
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    if (projectId) query.set("project", projectId);
    const text = await apiFetchText(
      `/api/accountant/clients/${encodeURIComponent(userId)}/pack/csv?${query.toString()}`
    );
    return { ok: true, data: withBom(text) };
  } catch (e) {
    return { ok: false, error: messageOf(e) };
  }
}

export async function getClientQbCsv(
  userId: string,
  month: string,
  projectId?: string,
  full = false
): Promise<ActionResult<string>> {
  try {
    await requireUser();
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    if (projectId) query.set("project", projectId);
    if (full) query.set("format", "full");
    const text = await apiFetchText(
      `/api/accountant/clients/${encodeURIComponent(userId)}/pack/qb-csv?${query.toString()}`
    );
    return { ok: true, data: withBom(text) };
  } catch (e) {
    return { ok: false, error: messageOf(e) };
  }
}

/**
 * fetch 的 text() 按规范会吃掉 BOM，而 Excel 与 QBO 靠它判断 UTF-8。
 * 下发到浏览器之前补回来，否则中文商户名在 Windows Excel 里是乱码。
 */
function withBom(text: string): string {
  return text.startsWith("\uFEFF") ? text : `\uFEFF${text}`;
}
