import { notFound, redirect } from "next/navigation";

import { getProjectById } from "@/lib/actions/project-actions";
import { getPriceHistory, getPriceRadar } from "@/lib/actions/price-actions";
import { auth } from "@/lib/auth";
import PriceHistoryClient from "./price-history-client";

export default async function PriceHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user) redirect("/auth/login");

  const project = await getProjectById(id, session.user.id);
  if (!project) notFound();

  // 取不到就当作还没有数据：价格信息是辅助信息，不该让整页 500
  const [history, radar] = await Promise.all([
    getPriceHistory(id).catch(() => null),
    getPriceRadar(id).catch(() => null),
  ]);

  return (
    <PriceHistoryClient
      projectId={id}
      projectName={project.name}
      history={history}
      radar={radar}
    />
  );
}
