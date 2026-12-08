import { FINAL_STAGES } from "@factory/shared";
import type { JobExecutor } from "./executor";
import type { RepoRef } from "./github/port";
import { IssueSource, type Job } from "./source/issues";

// A Box is the job's alone, so it is deleted when the job is over rather than left to idle (and bill).
// `releaseBox` does that for a job the loop has just ended. `sweepBoxes` is the safety net: it finds
// Boxes the factory created whose job is over (a failed start, a job closed by hand, an attempt that
// was retried, a delete that failed) and deletes them. It never touches a Box the factory didn't create.

/** A Box the factory created, from the Upstash listing. */
export type FactoryBox = { id: string; name: string };

/** The part of an executor the sweep needs; the Box executor implements it. */
export interface BoxSweeper {
  /** Boxes this factory created (tagged `factory`), paused or running. */
  factoryBoxes(): Promise<FactoryBox[]>;
  deleteBox(id: string): Promise<void>;
}

/** How long a finished job's Box is kept, for the owner to look at, before the sweep deletes it. */
export const BOX_GRACE_MS = 30 * 60_000;

/** `factory-<repo>-<issue>-a<attempt>`, as the Box executor names them; the repo may be cut short. */
export function parseBoxName(name: string | undefined): { repo: string; number: number; attempt: number } | null {
  const m = /^factory-(.+)-(\d+)-a(\d+)$/.exec(name ?? "");
  return m ? { repo: m[1]!, number: Number(m[2]), attempt: Number(m[3]) } : null;
}

/** Deletes the job's Box and takes its id off the status, so the panel doesn't link to a Box that is gone. */
export async function releaseBox(executor: JobExecutor, source: IssueSource, job: Job): Promise<Job> {
  try {
    await executor.cleanup(job);
  } catch (error) {
    console.error(JSON.stringify({ event: "box:delete-failed", job: `${job.issue.repo.owner}/${job.issue.repo.repo}#${job.issue.number}`, message: (error as Error).message }));
    return job; // the sweep tries again
  }
  if (!job.status.boxId) return job;
  return source.patchStatus(job, { boxId: null }).catch(() => job);
}

export type SweepReport = { deleted: string[]; kept: number; errors: string[] };

/**
 * Whether the Box of attempt `attempt` is no longer needed: its attempt was replaced, or the job
 * ended (a final stage, or the issue closed) at least `graceMs` ago.
 */
export function boxIsOrphaned(job: Job, attempt: number, now: number, graceMs: number): boolean {
  if (attempt > job.status.attempt) return false;
  const last = job.status.timeline.at(-1);
  const since = Date.parse(last?.at ?? job.status.updatedAt);
  if (!Number.isFinite(since) || now - since < graceMs) return false;
  if (attempt < job.status.attempt) return true;
  const stage = last?.stage;
  return (stage !== undefined && FINAL_STAGES.includes(stage)) || job.issue.state === "closed";
}

export async function sweepBoxes(sweeper: BoxSweeper, source: IssueSource, repos: readonly RepoRef[], now: number, graceMs = BOX_GRACE_MS): Promise<SweepReport> {
  const report: SweepReport = { deleted: [], kept: 0, errors: [] };
  const jobs = new Map<string, Job | null>();
  for (const box of await sweeper.factoryBoxes()) {
    const parsed = parseBoxName(box.name);
    // Not named like one of ours, or for a repo this factory doesn't serve: leave it alone.
    const candidates = parsed ? repos.filter((r) => r.repo === parsed.repo || (parsed.repo.length >= 40 && r.repo.startsWith(parsed.repo))) : [];
    if (!parsed || !candidates.length) {
      report.kept++;
      continue;
    }
    try {
      const found: Job[] = [];
      for (const repo of candidates) {
        const key = `${repo.owner}/${repo.repo}#${parsed.number}`;
        if (!jobs.has(key)) jobs.set(key, await source.job(repo, parsed.number));
        const job = jobs.get(key);
        if (job) found.push(job);
      }
      // Without a job to read, or with one still needing this Box, it stays.
      if (!found.length || found.some((j) => !boxIsOrphaned(j, parsed.attempt, now, graceMs))) {
        report.kept++;
        continue;
      }
      await sweeper.deleteBox(box.id);
      report.deleted.push(`${box.name} (${box.id})`);
    } catch (error) {
      report.errors.push(`${box.name}: ${(error as Error).message}`);
    }
  }
  return report;
}
