import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  getProjectStats,
  getProjectById,
  getProjectFindings,
  getOutstandingInvoices,
} from "@/lib/actions/project-actions";
import { getPriceRadar } from "@/lib/actions/price-actions";
import { getRecords } from "@/lib/actions/record-actions";
import { getIntakeSummary } from "@/lib/actions/intake-actions";
import { getCreditSummary } from "@/lib/actions/credit-actions";
import { getReviewQueue } from "@/lib/actions/review-actions";
import { getReconciliation } from "@/lib/actions/reconciliation-actions";
import ProjectDetailClient from "./project-detail-client";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user) redirect("/auth/login");

  // 检查项目是否存在且未删除
  const project = await getProjectById(id, session.user.id);
  if (!project) {
    redirect("/");
  }

  // 五个请求互不依赖，一起发，别串成五次往返。
  // 价格雷达与待补票据取不到时按「还没有数据」处理，不让它们拖垮整页
  const [stats, recordsPage, findings, outstanding, priceRadar, intakeSummary, creditSummary, reviewQueue, reconciliation] =
    await Promise.all([
      getProjectStats(id),
      getRecords(id),
      getProjectFindings(id),
      getOutstandingInvoices(id),
      getPriceRadar(id).catch(() => null),
      getIntakeSummary(id).catch(() => null),
      getCreditSummary(id).catch(() => null),
      getReviewQueue(id, 3).catch(() => null),
      getReconciliation(id).catch(() => null),
    ]);

  return (
    <ProjectDetailClient
      projectId={id}
      currency={project.currency}
      stats={stats}
      initialRecords={recordsPage.items}
      initialNextCursor={recordsPage.nextCursor}
      findings={findings}
      outstanding={outstanding}
      priceRadar={priceRadar}
      intakeSummary={intakeSummary}
      creditSummary={creditSummary}
      reviewQueue={reviewQueue}
      reconciliation={reconciliation?.summary ?? null}
    />
  );
}
