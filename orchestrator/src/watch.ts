import { stageLabel } from "@factory/shared";
import { repoKey, type GitHubPort, type RepoRef } from "./github/port";
import type { IssueSource, Job } from "./source/issues";

// For an hour after the factory merges a PR, it watches CI on the merge commit. If the base
// branch turns red there, it reverts the merge with a revert PR, merges that, and reopens the issue.

export const WATCH_MS = 60 * 60_000;

export type WatchReport = { reverted: string[]; errors: string[] };

export async function watchMerges(gh: GitHubPort, source: IssueSource, owners: readonly string[], repos: readonly RepoRef[], now: Date): Promise<WatchReport> {
  const report: WatchReport = { reverted: [], errors: [] };
  const since = new Date(now.getTime() - WATCH_MS - 10 * 60_000).toISOString();
  for (const repo of repos) {
    for (const issue of await gh.issuesWithLabel(repo, stageLabel("done"), { state: "all", since })) {
      const key = `${repoKey(repo)}#${issue.number}`;
      try {
        const job = await source.job(repo, issue.number);
        const merged = job?.status.merged;
        if (!job || !merged || merged.reverted || merged.watchEnded) continue;
        const checks = await gh.checks(repo, merged.sha);
        if (checks.failed.length) {
          await revert(gh, source, owners, job, checks.failed);
          report.reverted.push(key);
        } else if ((checks.passed.length && !checks.pending.length) || now.getTime() - Date.parse(merged.at) > WATCH_MS) {
          await source.patchStatus(job, { merged: { ...merged, watchEnded: true } });
        }
      } catch (error) {
        report.errors.push(`${key}: ${(error as Error).message}`);
      }
    }
  }
  return report;
}

async function revert(gh: GitHubPort, source: IssueSource, owners: readonly string[], job: Job, failed: string[]) {
  const merged = job.status.merged!;
  const { repo, number } = job.issue;
  const pr = job.status.pr;
  const original = pr ? await gh.pullRequest(repo, pr) : null;
  const subject = original?.title ?? `factory change for #${number}`;
  const head = await gh.branchSha(repo, merged.base);
  const mention = owners.map((o) => `@${o}`).join(" ");
  if (head !== merged.sha) {
    // Someone pushed on top, so a plain revert of the tree would undo their work too.
    await source.note(job, `revert-blocked:${merged.sha}`, `${mention} \`${merged.base}\` is red after the factory merged ${pr ? `#${pr}` : "this"} (failing: ${failed.join(", ")}), and other commits landed since, so the factory didn't revert it. Please look.`);
    await source.patchStatus(job, { merged: { ...merged, watchEnded: true } });
    return;
  }
  const branch = `revert/${number}-${merged.sha.slice(0, 7)}`;
  const revertSha = await gh.createRevertBranch(repo, { sha: merged.sha, branch, message: `revert: ${subject}\n\nThis reverts commit ${merged.sha}.\n\nRefs #${number}` });
  const revertPr = await gh.createPull(repo, {
    title: `revert: ${subject}`,
    body: `Reverts ${pr ? `#${pr}` : merged.sha}: \`${merged.base}\` turned red after the merge (failing: ${failed.join(", ")}).\n\nRefs #${number}`,
    head: branch,
    base: merged.base,
  });
  await gh.mergePull(repo, revertPr, { sha: revertSha, title: `revert: ${subject} (#${revertPr})` });
  await gh.setIssueState(repo, number, "open");
  const reopened = await source.patchStatus({ ...job, issue: { ...job.issue, state: "open" } }, { merged: { ...merged, reverted: true, watchEnded: true } });
  await source.fail(reopened, `\`${merged.base}\` turned red after the merge (failing: ${failed.join(", ")}), so the factory reverted it in #${revertPr}`);
}
