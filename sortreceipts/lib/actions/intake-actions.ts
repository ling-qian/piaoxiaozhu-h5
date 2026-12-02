"use server";

/**
 * 收票回执与客户进度链接。
 *
 * 项目页用登录态读 summary；客户页用 skipAuth 只凭令牌读进度。
 */

import { revalidatePath } from "next/cache";

import { apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";

export interface IntakeReceiptView {
  id: string;
  channel: string;
  status: string;
  originalName: string;
  contentType: string;
  createdAt: string;
  recordId: string | null;
  fileId: string | null;
  errorCode: string | null;
}

export interface IntakeCounts {
  received: number;
  recognized: number;
  needs_review: number;
  failed: number;
  skipped: number;
}

export interface IntakeLinkView {
  id: string;
  token: string;
  label: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface IntakeSummaryView {
  month: string;
  total: number;
  counts: IntakeCounts;
  recent: IntakeReceiptView[];
  link: IntakeLinkView | null;
}

export interface IntakeProgressView {
  projectName: string;
  month: string;
  total: number;
  counts: IntakeCounts;
  recent: IntakeReceiptView[];
  outstandingCount: number;
  expiresAt: string;
}

interface ReceiptPayload {
  id: string;
  channel: string;
  status: string;
  original_name: string | null;
  content_kind: string | null;
  created_at: string;
  record_id: string | null;
  file_id: string | null;
  error_code: string | null;
}

interface LinkPayload {
  id: string;
  token: string;
  label: string | null;
  expires_at: string;
  created_at: string;
}

function toReceipt(r: ReceiptPayload): IntakeReceiptView {
  return {
    id: r.id,
    channel: r.channel,
    status: r.status,
    originalName: r.original_name ?? "",
    contentType: r.content_kind ?? "",
    createdAt: r.created_at,
    recordId: r.record_id,
    fileId: r.file_id,
    errorCode: r.error_code,
  };
}

function toLink(l: LinkPayload): IntakeLinkView {
  return {
    id: l.id,
    token: l.token,
    label: l.label,
    expiresAt: l.expires_at,
    createdAt: l.created_at,
  };
}

export async function getIntakeSummary(projectId: string): Promise<IntakeSummaryView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<{
      month: string;
      total: number;
      counts: IntakeCounts;
      recent: ReceiptPayload[];
      link: LinkPayload | null;
    }>(`/api/projects/${projectId}/intake-summary`);

    return {
      month: data.month,
      total: data.total ?? 0,
      counts: data.counts,
      recent: (data.recent ?? []).map(toReceipt),
      link: data.link ? toLink(data.link) : null,
    };
  } catch {
    return null;
  }
}

export async function createIntakeLink(
  projectId: string,
  rotate = false
): Promise<IntakeLinkView | null> {
  const session = await auth();
  if (!session?.user) return null;

  try {
    const data = await apiFetch<LinkPayload>(`/api/projects/${projectId}/intake-links`, {
      method: "POST",
      body: { rotate },
    });
    revalidatePath(`/project/${projectId}`);
    return toLink(data);
  } catch {
    return null;
  }
}

export async function revokeIntakeLink(id: string, projectId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  try {
    await apiFetch(`/api/intake-links/${id}`, { method: "DELETE" });
    revalidatePath(`/project/${projectId}`);
    return true;
  } catch {
    return false;
  }
}

/** 客户页：不走登录态，只凭链接令牌；失败返回 null 让页面 404 */
export async function getIntakeProgress(token: string): Promise<IntakeProgressView | null> {
  try {
    const data = await apiFetch<{
      project_name: string;
      month: string;
      total: number;
      counts: IntakeCounts;
      recent: ReceiptPayload[];
      outstanding_count: number;
      expires_at: string;
    }>(`/api/public/intake/${encodeURIComponent(token)}`, { skipAuth: true });

    return {
      projectName: data.project_name,
      month: data.month,
      total: data.total ?? 0,
      counts: data.counts,
      recent: (data.recent ?? []).map(toReceipt),
      outstandingCount: data.outstanding_count ?? 0,
      expiresAt: data.expires_at,
    };
  } catch {
    return null;
  }
}
