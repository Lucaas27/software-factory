import { requireOwner } from "@/lib/auth";
import { JobDetail } from "@/components/panel/job-detail";
import { JobDialog } from "@/components/panel/job-dialog";

export const dynamic = "force-dynamic";

/** A card on the board opens its job here, over the board. The full page stays one click away. */
export default async function JobPopup({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  await requireOwner();
  const p = await params;
  return (
    <JobDialog repo={p.repo} number={p.number} href={`/jobs/${p.owner}/${p.repo}/${p.number}`}>
      <JobDetail {...p} popup />
    </JobDialog>
  );
}
