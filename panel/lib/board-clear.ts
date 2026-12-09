import type { JobView } from "./inbox";

/** Columns the board can clear: finished jobs that only pile up (Stopped is the column for jobs stopped by a closed issue or a lost label). */
export const CLEARABLE = ["done", "failed", "stopped"] as const;
export type Clearable = (typeof CLEARABLE)[number];
/** Per column, the time it was last cleared. Jobs not updated since then are hidden. */
export type Cleared = Partial<Record<Clearable, string>>;

/** Hides jobs in a cleared column that haven't changed since the clear. A retry or reopen shows again. */
export function withoutCleared<T extends Pick<JobView, "stage" | "updatedAt">>(jobs: readonly T[], cleared: Cleared): T[] {
  return jobs.filter((j) => {
    const at = (CLEARABLE as readonly string[]).includes(j.stage) ? cleared[j.stage as Clearable] : undefined;
    return !at || j.updatedAt > at;
  });
}
