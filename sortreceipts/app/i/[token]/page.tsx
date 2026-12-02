import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getIntakeProgress } from "@/lib/actions/intake-actions";
import IntakeClient from "./intake-client";

/**
 * 客户免登录收票页。
 *
 * 令牌就是凭据：不要求登录，也不进搜索引擎。
 * 页面只展示收到/待补计数与文件状态，不展示金额与原图。
 */
export const metadata: Metadata = {
  title: "收票进度",
  robots: { index: false, follow: false },
};

export default async function IntakePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = await getIntakeProgress(token);
  if (!data) notFound();

  return <IntakeClient token={token} data={data} />;
}
