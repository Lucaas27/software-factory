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

/** One board column's jobs. The queued column lists its issues lowest number first, as the orchestrator claims them. */
export function columnItems(jobs: readonly JobView[], stage: string): JobView[] {
  const items = jobs.filter((j) => j.stage === stage);
  return stage === "queued" ? items.sort((a, b) => a.number - b.number) : items;
}
