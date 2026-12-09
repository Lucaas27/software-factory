import { isPrioritised } from "@factory/shared";
import type { JobView } from "./inbox";

/** The queue's claim order: prioritised issues first, then by issue number, oldest first. */
export function queueOrder(a: JobView, b: JobView): number {
  return Number(isPrioritised(b.labels)) - Number(isPrioritised(a.labels)) || a.number - b.number;
}

/**
 * The job list's rows. Queued jobs come first in claim order (prioritised first, then issue-number
 * order), which is the order the orchestrator claims them. Everything else stays newest update first.
 */
export function orderJobRows(jobs: readonly JobView[]): JobView[] {
  const queued = jobs.filter((j) => j.stage === "queued").sort(queueOrder);
  const rest = jobs.filter((j) => j.stage !== "queued").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...queued, ...rest];
}

/** One board column's jobs. The queued column is in claim order, as the orchestrator claims them. */
export function columnItems(jobs: readonly JobView[], stage: string): JobView[] {
  const items = jobs.filter((j) => j.stage === stage);
  return stage === "queued" ? items.sort(queueOrder) : items;
}
