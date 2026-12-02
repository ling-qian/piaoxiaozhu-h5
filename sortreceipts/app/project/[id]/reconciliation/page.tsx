import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { getProjectById } from "@/lib/actions/project-actions";
import { getReconciliation } from "@/lib/actions/reconciliation-actions";
import ReconciliationClient from "./reconciliation-client";

export default async function ReconciliationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user) redirect("/auth/login");

  const project = await getProjectById(id, session.user.id);
  if (!project) redirect("/");

  const reconciliation = await getReconciliation(id);

  return (
    <ReconciliationClient
      projectId={id}
      projectName={project.name}
      currency={project.currency}
      initial={reconciliation}
    />
  );
}
