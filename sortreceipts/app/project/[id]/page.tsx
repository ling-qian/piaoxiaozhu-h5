import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getProjectStats, getProjectById, getProjectFindings } from "@/lib/actions/project-actions";
import { getPriceHistory } from "@/lib/actions/price-actions";
import { getRecords } from "@/lib/actions/record-actions";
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

  // 四个请求互不依赖，一起发，别串成四次往返。
  // 价格历史取不到时按「还没有数据」处理，不让它拖垮整页
  const [stats, recordsPage, findings, priceHistory] = await Promise.all([
    getProjectStats(id),
    getRecords(id),
    getProjectFindings(id),
    getPriceHistory(id).catch(() => null),
  ]);

  return (
    <ProjectDetailClient
      projectId={id}
      currency={project.currency}
      stats={stats}
      initialRecords={recordsPage.items}
      initialNextCursor={recordsPage.nextCursor}
      findings={findings}
      priceHistory={priceHistory}
    />
  );
}
