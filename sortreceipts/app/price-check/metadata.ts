/**
 * 免费比价页的 metadata。
 *
 * 两个物理页面各写一遍标题描述，迟早在其中一边忘了改；
 * 和指南页一样，路径、canonical、hreflang 都在这里统一生成。
 */

import type { Metadata } from "next";

import { NEXT_PUBLIC_BASE_URL } from "@/lib/env";

import type { ToolLocale } from "./content";

export function priceCheckPath(locale: ToolLocale): string {
  return locale === "zh" ? "/zh/price-check" : "/price-check";
}

export function priceCheckMetadata(locale: ToolLocale): Metadata {
  const base = NEXT_PUBLIC_BASE_URL.replace(/\/$/, "");
  const path = priceCheckPath(locale);
  const isZh = locale === "zh";

  const title = isZh
    ? "免费比价：两张供应商账单，看清哪些进货涨价了"
    : "Free supplier price check: compare two invoices and see what went up";
  const description = isZh
    ? "上传同一家供应商的上次和本次账单，AI 逐项对比进货单价，标出涨价与降价。无需注册，识别后立即删除图片。"
    : "Upload last month's and this month's supplier bills. AI compares every line item and highlights price increases and drops. No sign-up, images deleted after scanning.";

  const alternates = {
    canonical: path,
    languages: {
      en: "/price-check",
      "zh-CN": "/zh/price-check",
      "x-default": "/price-check",
    },
  };

  return {
    title: `${title} | SortReceipts`,
    description,
    alternates,
    openGraph: {
      title,
      description,
      url: `${base}${path}`,
      siteName: "SortReceipts",
      type: "website",
      images: [{ url: "/og.png", width: 1200, height: 630, alt: title }],
    },
    robots: { index: true, follow: true },
  };
}
