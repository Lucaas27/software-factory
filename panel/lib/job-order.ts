import type { JobView } from "./inbox";

/**
 * The job list's rows. Queued jobs come first in issue-number order, oldest number first, which is
 * the order the orchestrator claims them. Everything else stays newest update first.
 */
export function orderJobRows(jobs: readonly JobView[]): JobView[] {
  const queued = jobs.filter((j) => j.stage === "queued").sort((a, b) => a.number - b.number);
  const rest = jobs.filter((j) => j.stage !== "queued").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...queued, ...rest];
}
