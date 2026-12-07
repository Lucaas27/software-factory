import { Badge } from "@/components/ui/badge";
import { settings } from "@/lib/github";
import { inbox, loadJobs, needsOwner } from "@/lib/jobs";

/** How many inbox items wait on the owner; a dot on the icon while the rail is collapsed. */
export async function InboxCount() {
  const [jobs, s] = await Promise.all([loadJobs().catch(() => []), settings().catch(() => null)]);
  if (!s) return null;
  const count = needsOwner(inbox(jobs, Object.fromEntries(Object.entries(s.repos).map(([k, v]) => [k, v.merge])))).length;
  if (count === 0) return null;
  return (
    <>
      <Badge variant="secondary" size="sm" className="tabular-nums in-data-collapsed:hidden" aria-label={`${count} waiting on you`}>
        {count}
      </Badge>
      <span aria-hidden className="absolute top-1.5 left-6 hidden size-1.5 rounded-full bg-primary in-data-collapsed:block" />
    </>
  );
}
