"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Clock, FileText, Image as ImageIcon, Upload } from "lucide-react";

import type { IntakeProgressView } from "@/lib/actions/intake-actions";
import { useI18n } from "@/lib/i18n";

const MAX_BYTES = 15 * 1024 * 1024;

type UploadStatus = "pending" | "uploading" | "done" | "duplicate" | "warning" | "error";

interface UploadItem {
  id: string;
  file: File;
  status: UploadStatus;
  error?: string;
}

function statusMeta(t: (key: string) => string, status: string) {
  if (status === "recognized") {
    return { label: t("intake.status.recognized"), cls: "text-emerald-600 bg-emerald-50" };
  }
  if (status === "needs_review") {
    return { label: t("intake.status.needsReview"), cls: "text-amber-600 bg-amber-50" };
  }
  if (status === "failed") {
    return { label: t("intake.status.failed"), cls: "text-rose-600 bg-rose-50" };
  }
  if (status === "skipped") {
    return { label: t("intake.status.skipped"), cls: "text-slate-500 bg-slate-100" };
  }
  return { label: t("intake.status.received"), cls: "text-brand bg-brand/10" };
}

export default function IntakeClient({
  token,
  data,
}: {
  token: string;
  data: IntakeProgressView;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);

  function addFiles(files: FileList | File[]) {
    const next: UploadItem[] = [];
    for (const file of Array.from(files)) {
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      if (!isImage && !isPdf) {
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          file,
          status: "error",
          error: t("intake.unsupported"),
        });
        continue;
      }
      if (file.size > MAX_BYTES) {
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          file,
          status: "error",
          error: t("intake.fileTooLarge"),
        });
        continue;
      }
      next.push({
        id: `${Date.now()}-${Math.random()}`,
        file,
        status: "pending",
      });
    }
    setItems((prev) => [...prev, ...next]);
  }

  function updateItem(id: string, patch: Partial<UploadItem>) {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  async function uploadAll() {
    if (uploading) return;
    const pending = items.filter((item) => item.status === "pending" || item.status === "error");
    if (pending.length === 0) return;

    setUploading(true);
    try {
      for (const item of pending) {
        updateItem(item.id, { status: "uploading", error: undefined });
        const form = new FormData();
        form.append("file", item.file);

        try {
          const resp = await fetch(`/api/intake/${encodeURIComponent(token)}`, {
            method: "POST",
            body: form,
          });
          const body = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            updateItem(item.id, {
              status: "error",
              error: body?.detail || t("intake.error"),
            });
            continue;
          }
          if (body?.status === "duplicate") {
            updateItem(item.id, { status: "duplicate" });
          } else if (body?.status === "failed") {
            updateItem(item.id, { status: "warning", error: body?.error_code || "" });
          } else if (body?.status === "needs_review") {
            updateItem(item.id, { status: "warning" });
          } else {
            updateItem(item.id, { status: "done" });
          }
        } catch {
          updateItem(item.id, { status: "error", error: t("intake.error") });
        }
      }
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  const pendingCount = items.filter(
    (item) => item.status === "pending" || item.status === "error"
  ).length;

  return (
    <div className="min-h-screen bg-[#F7F8FA] px-4 py-8">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <div>
          <p className="text-xs text-[#94A3B8]">票小助</p>
          <h1 className="text-xl font-semibold text-[#0F172A] mt-1">{data.projectName}</h1>
          <p className="text-sm text-[#64748B] mt-1">{t("intake.clientHint")}</p>
        </div>

        <div className="bg-white rounded-md p-5 shadow-card">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-[#64748B]">
              {t("intake.receivedCount").replace("{n}", String(data.total))}
            </span>
            <span className="text-xs text-[#94A3B8]">{data.month}</span>
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="px-2 py-1 rounded-full bg-emerald-50 text-emerald-600">
              {t("intake.status.recognized")} {data.counts.recognized}
            </span>
            <span className="px-2 py-1 rounded-full bg-amber-50 text-amber-600">
              {t("intake.status.needsReview")} {data.counts.needs_review}
            </span>
            <span className="px-2 py-1 rounded-full bg-rose-50 text-rose-600">
              {t("intake.status.failed")} {data.counts.failed}
            </span>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100">
            {data.outstandingCount > 0 ? (
              <p className="text-sm text-[#0F172A]">
                {t("intake.outstanding").replace("{n}", String(data.outstandingCount))}
              </p>
            ) : (
              <p className="text-sm text-emerald-600">{t("intake.outstandingDone")}</p>
            )}
          </div>
        </div>

        <div className="bg-white rounded-md p-5 shadow-card">
          <h2 className="text-sm font-semibold text-[#0F172A]">{t("intake.uploadTitle")}</h2>
          <p className="text-xs text-[#64748B] mt-1">{t("intake.uploadHint")}</p>

          <input
            ref={inputRef}
            type="file"
            accept="image/*,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-4 w-full border border-dashed border-slate-300 rounded-md py-6 flex flex-col items-center gap-2 text-[#64748B] hover:border-brand hover:text-brand transition-colors"
          >
            <Upload className="w-6 h-6" />
            <span className="text-sm">{t("intake.choose")}</span>
          </button>

          {items.length > 0 && (
            <ul className="mt-4 space-y-2">
              {items.map((item) => (
                <li key={item.id} className="flex items-start gap-2 text-sm">
                  {item.file.type.startsWith("image/") ? (
                    <ImageIcon className="w-4 h-4 text-[#94A3B8] mt-0.5 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-[#94A3B8] mt-0.5 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[#0F172A]">{item.file.name}</p>
                    <p className="text-xs mt-0.5">
                      {item.status === "pending" && (
                        <span className="text-[#94A3B8]">{t("intake.pending")}</span>
                      )}
                      {item.status === "uploading" && (
                        <span className="text-brand">{t("intake.uploading")}</span>
                      )}
                      {item.status === "done" && (
                        <span className="text-emerald-600">{t("intake.done")}</span>
                      )}
                      {item.status === "duplicate" && (
                        <span className="text-slate-500">{t("intake.duplicate")}</span>
                      )}
                      {item.status === "warning" && (
                        <span className="text-amber-600">{t("intake.needsReviewHint")}</span>
                      )}
                      {item.status === "error" && (
                        <span className="text-rose-600">{item.error || t("intake.error")}</span>
                      )}
                    </p>
                  </div>
                  {item.status === "done" && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  )}
                  {item.status === "warning" && (
                    <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  {item.status === "error" && (
                    <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  )}
                  {item.status === "uploading" && (
                    <Clock className="w-4 h-4 text-brand shrink-0" />
                  )}
                </li>
              ))}
            </ul>
          )}

          {pendingCount > 0 && (
            <button
              type="button"
              onClick={uploadAll}
              disabled={uploading}
              className="mt-4 w-full bg-brand text-white rounded-md py-2.5 text-sm font-medium disabled:opacity-60 btn-press"
            >
              {uploading
                ? t("intake.uploading")
                : t("intake.uploadCount").replace("{n}", String(pendingCount))}
            </button>
          )}
        </div>

        <div className="bg-white rounded-md p-5 shadow-card">
          <h2 className="text-sm font-semibold text-[#0F172A]">{t("intake.recent")}</h2>
          {data.recent.length === 0 ? (
            <p className="text-xs text-[#94A3B8] mt-2">{t("intake.noRecent")}</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {data.recent.map((r) => {
                const meta = statusMeta(t, r.status);
                return (
                  <li key={r.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-[#0F172A] truncate">
                        {r.originalName || t("intake.unnamed")}
                      </p>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        {new Date(r.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${meta.cls}`}>
                      {meta.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <p className="text-center text-xs text-[#94A3B8]">
          {t("intake.expires").replace("{date}", new Date(data.expiresAt).toLocaleDateString())}
        </p>
      </div>
    </div>
  );
}
