import { requireOwner } from "@/lib/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { JobDetail } from "@/components/panel/job-detail";
import { JOBS, realtimeFor } from "@/lib/realtime";

export const dynamic = "force-dynamic";

export default async function JobPage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  await requireOwner();
  return (
    <>
      <AutoRefresh realtime={realtimeFor(JOBS)} />
      <JobDetail {...(await params)} />
    </>
  );
}
