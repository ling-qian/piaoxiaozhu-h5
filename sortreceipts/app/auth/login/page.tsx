"use client";

import { useEffect, useState } from "react";
import { login } from "@/lib/actions/auth-actions";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/toast";
import { useI18n } from "@/lib/i18n";

/** 只接受站内路径，避免 callbackUrl 被用来做开放重定向 */
function safeCallback(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default function LoginPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { t } = useI18n();
  const [callback, setCallback] = useState("/");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});

  // 读 window 而不是 useSearchParams：这个页面是静态渲染的，
  // useSearchParams 需要额外包一层 Suspense，而这里只需要登录后跳哪儿。
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setCallback(safeCallback(params.get("callbackUrl")));
  }, []);

  function validate(): boolean {
    const errs: { email?: string; password?: string } = {};
    if (!email.trim()) {
      errs.email = t("auth.emailRequired");
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errs.email = t("auth.emailInvalid");
    }
    if (!password) {
      errs.password = t("auth.passwordRequired");
    } else if (password.length < 6) {
      errs.password = t("auth.passwordMinLength");
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    try {
      const result = await login(email, password);
      if (!result.ok) {
        showToast(result.error || t("auth.loginFailed"), "error");
      } else {
        showToast(t("auth.loginSuccess"), "success");
        router.push(callback);
        router.refresh();
      }
    } catch {
      showToast(t("auth.loginError"), "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col justify-center px-8 bg-gradient-to-b from-brand-bg to-white">
      <div className="mx-auto w-full max-w-md">
      <div className="animate-fade-in-up">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="" width={56} height={56} className="mb-4" />
        <h1 className="text-3xl font-bold text-brand mb-2">{t("auth.loginTitle")}</h1>
        <p className="text-sm text-[#64748B] mb-8">{t("auth.loginSubtitle")}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 animate-fade-in-up stagger-2" noValidate>
        <div>
          <label className="block text-sm text-[#475569] mb-1.5">{t("auth.emailLabel")}</label>
          <input
            type="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setErrors((p) => ({ ...p, email: undefined })); }}
            className={`w-full border rounded-xl px-4 py-3 text-sm bg-white focus:outline-none transition-colors ${
              errors.email ? "border-[#DC2626] focus:border-[#DC2626]" : "border-[#E2E8F0] focus:border-brand"
            }`}
            placeholder={t("auth.emailPlaceholder")}
            required
          />
          {errors.email && (
            <p className="text-xs text-[#DC2626] mt-1">{errors.email}</p>
          )}
        </div>
        <div>
          <label className="block text-sm text-[#475569] mb-1.5">{t("auth.passwordLabel")}</label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => { setPassword(e.target.value); setErrors((p) => ({ ...p, password: undefined })); }}
              className={`w-full border rounded-xl px-4 py-3 pr-11 text-sm bg-white focus:outline-none transition-colors ${
                errors.password ? "border-[#DC2626] focus:border-[#DC2626]" : "border-[#E2E8F0] focus:border-brand"
              }`}
              placeholder={t("auth.passwordPlaceholder")}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#475569] transition-colors"
              aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
            >
              {showPassword ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
          {errors.password && (
            <p className="text-xs text-[#DC2626] mt-1">{errors.password}</p>
          )}
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full bg-brand text-white py-3 rounded-xl font-medium disabled:opacity-50 btn-press"
        >
          {loading ? t("auth.loggingIn") : t("auth.login")}
        </button>
      </form>

      <p className="text-center text-sm text-[#64748B] mt-6 animate-fade-in-up stagger-3">
        {t("auth.noAccountYet")}
        <button
          onClick={() =>
            router.push(
              callback === "/" ? "/auth/register" : `/auth/register?callbackUrl=${encodeURIComponent(callback)}`
            )
          }
          className="text-brand font-medium ml-1 btn-press"
        >
          {t("auth.registerNow")}
        </button>
      </p>
      </div>
    </div>
  );
}