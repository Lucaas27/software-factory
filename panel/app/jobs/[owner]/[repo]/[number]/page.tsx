import { requireOwner } from "@/lib/auth";
import { JobDetail } from "@/components/panel/job-detail";

export const dynamic = "force-dynamic";

export default async function JobPage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  await requireOwner();
  return <JobDetail {...(await params)} />;
}
