import { notFound, redirect } from "next/navigation";

import PackView from "@/app/pack/pack-view";
import { getClientPack } from "@/lib/actions/accountant-actions";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * 会计看某个客户的交付包。
 *
 * 复用 `/pack` 的展示组件，只是只读、没有分享与导出按钮——
 * 导出入口放在工作台上，会计按客户逐个下载，不需要在详情页再来一遍。
 */
export default async function AccountantClientPackPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ project?: string; month?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/auth/login");

  const { userId } = await params;
  const sp = await searchParams;
  // 月份缺省时由后端取该客户最近有数据的月份，这里不猜
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : "";

  const result = await getClientPack(userId, month, sp.project);
  // 不是会计、不是名下客户，都按「页面不存在」处理，不区分两种失败
  if (!result.ok) notFound();

  return <PackView pack={result.data} projectName={result.data.project_name} readOnly />;
}
