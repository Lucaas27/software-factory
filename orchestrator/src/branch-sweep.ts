import { parseBranch } from "@factory/shared";
import type { GitHubPort, RepoRef } from "./github/port";
import { repoKey } from "./github/port";

// Factory branches (`<type>/<issue>-<slug>`, with `-a<n>` for retries) are left behind once their PR
// is over. `sweepBranches` deletes them, but only when nothing still needs them:
//   - the PR merged (the work is on the default branch), or
//   - the PR closed without merging and the issue is closed, or a newer attempt replaced the branch.
// A branch with an open PR, or with no PR yet, is never touched. Other branches are never touched.

/** Deletes at most this many branches per sweep, so the first sweep after an upgrade doesn't flood the API. */
export const MAX_BRANCH_DELETES = 20;

export type BranchSweepReport = { deleted: string[]; errors: string[] };

/** Whether a factory branch may be deleted now, given its PRs, whether its issue is closed, and whether a newer attempt replaced it. */
export function branchIsFinished(prs: { state: "open" | "closed"; merged: boolean }[], issueClosed: boolean, supersededByNewer: boolean): boolean {
  if (prs.length === 0 || prs.some((p) => p.state === "open")) return false;
  if (prs.some((p) => p.merged)) return true;
  return issueClosed || supersededByNewer;
}

export async function sweepBranches(gh: GitHubPort, repos: readonly RepoRef[], maxDeletes = MAX_BRANCH_DELETES): Promise<BranchSweepReport> {
  const report: BranchSweepReport = { deleted: [], errors: [] };
  for (const repo of repos) {
    try {
      const defaultBranch = await gh.defaultBranch(repo);
      const factory = (await gh.branches(repo)).flatMap((name) => {
        const parsed = name === defaultBranch ? null : parseBranch(name);
        return parsed ? [{ name, ...parsed }] : [];
      });
      for (const branch of factory) {
        if (report.deleted.length >= maxDeletes) return report;
        const prs = await gh.pullsForBranch(repo, branch.name);
        if (prs.length === 0 || prs.some((p) => p.state === "open")) continue;
        const merged = prs.some((p) => p.merged);
        const supersededByNewer = factory.some((o) => o.issue === branch.issue && o.attempt > branch.attempt);
        // The issue only matters for a PR that closed unmerged; a failed lookup keeps the branch.
        const issueClosed = !merged && !supersededByNewer && (await gh.issue(repo, branch.issue).catch(() => null))?.state === "closed";
        if (!branchIsFinished(prs, issueClosed, supersededByNewer)) continue;
        await gh.deleteBranch(repo, branch.name);
        report.deleted.push(`${repoKey(repo)}:${branch.name}`);
      }
    } catch (error) {
      report.errors.push(`${repoKey(repo)}: ${(error as Error).message}`);
    }
  }
  return report;
}
