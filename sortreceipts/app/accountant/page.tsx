import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import AccountantWorkbench from "./accountant-client";

export const dynamic = "force-dynamic";

/**
 * 会计工作台入口。
 *
 * 不做 role 级跳转：未绑定的普通账号进来会看到绑定表单，
 * 这正是「会计就是普通账号」的体现——一个页面同时服务两种状态。
 */
export default async function AccountantPage() {
  const session = await auth();
  if (!session?.user) redirect("/auth/login?callbackUrl=/accountant");

  return <AccountantWorkbench />;
}
