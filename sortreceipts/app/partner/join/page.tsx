import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import PartnerJoin from "./partner-join";

export const dynamic = "force-dynamic";

/**
 * 邀请链接落地页：/partner/join?code=XXXX
 *
 * 未登录先送去登录，并把带 code 的完整地址作为 callbackUrl 带过去，
 * 登录后回到这里自动认领——会计不需要理解「注册」和「绑定」是两件事。
 */
export default async function PartnerJoinPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>;
}) {
  const session = await auth();
  const raw = (await searchParams).code;
  const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  const target = `/partner/join${code ? `?code=${encodeURIComponent(code)}` : ""}`;

  if (!session?.user) {
    redirect(`/auth/login?callbackUrl=${encodeURIComponent(target)}`);
  }

  return <PartnerJoin code={code} />;
}
