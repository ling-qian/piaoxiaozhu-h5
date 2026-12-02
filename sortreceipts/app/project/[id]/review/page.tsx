import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { getProjectById } from "@/lib/actions/project-actions";
import { getReviewQueue } from "@/lib/actions/review-actions";
import ReviewClient from "./review-client";

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user) redirect("/auth/login");

  const project = await getProjectById(id, session.user.id);
  if (!project) redirect("/");

  // 复核页要一次看全，最多取 200 条；超过的下一轮处理
  const queue = await getReviewQueue(id, 200);

  return (
    <ReviewClient
      projectId={id}
      projectName={project.name}
      currency={project.currency}
      queue={queue}
    />
  );
}
