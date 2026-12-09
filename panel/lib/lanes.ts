import type { JobView } from "./inbox";

/** Set by the board's Lanes switch. A cookie, so the choice is remembered per browser and the server renders it. */
export const LANES_COOKIE = "factory-lanes";

export type Lane = { repo: string; jobs: JobView[] };

/** Whether the lanes switch is on, from the cookie's value. */
export const lanesOn = (cookie: string | undefined) => cookie === "1";

/** Groups jobs into one lane per repository, A to Z. Jobs keep their order inside a lane. */
export function lanesOf(jobs: readonly JobView[]): Lane[] {
  const byRepo = new Map<string, JobView[]>();
  for (const job of jobs) byRepo.set(job.repo, [...(byRepo.get(job.repo) ?? []), job]);
  return [...byRepo].sort(([a], [b]) => a.localeCompare(b)).map(([repo, rows]) => ({ repo, jobs: rows }));
}

/** The short name a card or row shows: `owner/repo` becomes `repo`. */
export const repoName = (repo: string) => repo.split("/")[1] ?? repo;
