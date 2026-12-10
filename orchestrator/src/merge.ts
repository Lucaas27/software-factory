import { ACTION_LABELS, MAX_SEND_BACKS, renderDecision, type Status } from "@factory/shared";
import { releaseBox } from "./box-sweep";
import type { JobExecutor } from "./executor";
import type { Checks, Comment, GitHubPort, PullRequest } from "./github/port";
import type { IssueSource, Job } from "./source/issues";

// What happens to a job's PR once the agent hands it over: the owner's approve or request-changes
// labels, the repo's merge mode (off, trial, merge when confident), conflicts, and merges or
// closes done by hand on GitHub. `decide` is pure; `handlePr` carries it out, once per head SHA.

/** Times the factory sends a red CI run back to the agent before handing the PR over. */
export const MAX_CI_FIXES = 2;

export type MergeMode = "off" | "trial" | "confident";

export type PrFacts = {
  pr: PullRequest;
  checks: Checks;
  files: string[];
  labels: string[];
  mode: MergeMode;
  requireBugbot: boolean;
  bugbot: { reviewed: boolean; findings: number };
  status: Status;
};

export type Decision =
  | { kind: "merged" }
  | { kind: "closed" }
  | { kind: "changes" }
  | { kind: "conflict" }
  | { kind: "merge"; why: "approved" | "confident" }
  /** Approved or confident, but CI or GitHub isn't ready yet. */
  | { kind: "wait"; approved: boolean; reasons: string[] }
  /** Left for the owner. In trial mode `wouldMerge` says what confident mode would have done. */
  | { kind: "handover"; trial: boolean; wouldMerge: boolean; reasons: string[] };

const UI_FILE = /\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less)$/i;
const TEST_FILE = /(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[a-z]+$/i;
export const changesUi = (files: readonly string[]) => files.some((f) => UI_FILE.test(f) && !TEST_FILE.test(f));
export const isBugbot = (login: string) => /cursor|bugbot/i.test(login);

export function decide(f: PrFacts): Decision {
  if (f.pr.merged) return { kind: "merged" };
  if (f.pr.state === "closed") return { kind: "closed" };
  if (f.labels.includes(ACTION_LABELS.changesRequested)) return { kind: "changes" };
  if (f.pr.mergeable === false) return { kind: "conflict" };

  // Things that only need time: CI running, GitHub still computing mergeability.
  const notReady: string[] = [];
  if (f.checks.pending.length) notReady.push(`checks still running: ${f.checks.pending.join(", ")}`);
  if (f.pr.mergeable === null) notReady.push("GitHub is still checking for conflicts");
  // GitHub refused to start these runs because of the account's billing. Fixing billing unblocks them; the agent can't.
  if (f.checks.blocked?.length) notReady.unshift(`GitHub billing blocked CI (${f.checks.blocked.join(", ")}): fix the account's payment or Actions spending limit in GitHub billing settings`);
  // Things that won't fix themselves.
  const broken: string[] = [];
  if (f.checks.failed.length) broken.push(`checks failing: ${f.checks.failed.join(", ")}`);

  if (f.labels.includes(ACTION_LABELS.mergeApproved)) {
    if (!notReady.length && !broken.length) return { kind: "merge", why: "approved" };
    return { kind: "wait", approved: true, reasons: [...broken, ...notReady] };
  }

  // Merge when confident: every condition in the spec, or a reason why not.
  const doubts: string[] = [];
  const a = f.status.assessment;
  if (f.labels.includes("merge:handover")) doubts.push("the issue is labelled merge:handover");
  if (!a || a.recommendation !== "merge" || !a.confident) doubts.push(`the agent recommends handing over${a?.reason ? `: ${a.reason}` : ""}`);
  if (!f.checks.passed.length && !f.checks.pending.length && !f.checks.failed.length && !f.checks.blocked?.length) doubts.push("no CI checks ran on the PR");
  const ev = f.status.evidence;
  if (!ev) doubts.push("the agent didn't run the factory's verify tool");
  else if (ev.sha !== f.pr.headSha) doubts.push("the verify evidence is for an older commit than the PR's head");
  else if (!ev.passed) doubts.push("the agent's verify run failed");
  if (f.requireBugbot && !f.bugbot.reviewed) doubts.push('Bugbot hasn\'t reviewed the latest commit (if Bugbot isn\'t installed on this repo, untick "Require a Bugbot review" in Repositories)');
  if (f.requireBugbot && f.bugbot.findings) doubts.push(`Bugbot left ${f.bugbot.findings} finding${f.bugbot.findings === 1 ? "" : "s"} on the latest commit`);
  const unmet = a?.acceptance.filter((c) => !c.met) ?? [];
  if (unmet.length) doubts.push(`acceptance criteria not met: ${unmet.map((c) => c.criterion).join("; ")}`);
  if (changesUi(f.files) && !a?.browser?.checked) doubts.push(`the PR changes UI files and the agent didn't check them in a browser${a?.browser?.notChecked ? `: ${a.browser.notChecked}` : ""}`);
  if (changesUi(f.files) && !a?.screenshots.length) doubts.push("the PR changes UI files but has no screenshots");
  const reasons = [...broken, ...doubts];

  if (f.mode === "confident") {
    if (!reasons.length && !notReady.length) return { kind: "merge", why: "confident" };
    if (!reasons.length) return { kind: "wait", approved: false, reasons: notReady };
    return { kind: "handover", trial: false, wouldMerge: false, reasons };
  }
  if (f.mode === "trial") {
    if (notReady.length && !reasons.length) return { kind: "wait", approved: false, reasons: notReady };
    return { kind: "handover", trial: true, wouldMerge: !reasons.length, reasons };
  }
  return { kind: "handover", trial: false, wouldMerge: false, reasons: [] };
}

export type PrSettings = { mode: MergeMode; requireBugbot: boolean };

/** Gathers the facts for a job at `pr` and acts on the decision. Returns the job as it now is. */
export async function handlePr(
  gh: GitHubPort,
  source: IssueSource,
  executor: JobExecutor,
  owners: readonly string[],
  job: Job,
  settings: PrSettings,
  now: Date = new Date(),
  // False when no slot is free: a job sent back to its agent waits for one, so nothing is resumed now.
  mayResume = true,
): Promise<{ job: Job; decision: Decision | null }> {
  const number = job.status.pr;
  if (!number) return { job, decision: null };
  const repo = job.issue.repo;
  const pr = await gh.pullRequest(repo, number);
  const open = pr.state === "open";
  const [checks, files, reviews, reviewComments] = open
    ? await Promise.all([gh.checks(repo, pr.headSha), gh.pullFiles(repo, number), settings.requireBugbot ? gh.reviews(repo, number) : [], settings.requireBugbot ? gh.reviewComments(repo, number) : []])
    : [{ passed: [], pending: [], failed: [] }, [], [], []];
  const decision = decide({
    pr,
    checks,
    files,
    labels: job.issue.labels,
    mode: settings.mode,
    requireBugbot: settings.requireBugbot,
    bugbot: {
      reviewed: reviews.some((r) => isBugbot(r.author) && r.commitId === pr.headSha),
      findings: reviewComments.filter((c) => isBugbot(c.author) && c.commitId === pr.headSha).length,
    },
    status: job.status,
  });
  const sha = pr.headSha.slice(0, 12);
  const withoutAction = (labels: string[]) => labels.filter((l) => l !== ACTION_LABELS.mergeApproved && l !== ACTION_LABELS.changesRequested);

  // CI went red on the agent's latest commit: the factory watched it (the agent doesn't wait in its
  // session), and sends the failure back a limited number of times before leaving it to the owner.
  const sendBacks = job.status.sendBacks;
  if (
    mayResume &&
    open &&
    (decision.kind === "wait" || decision.kind === "handover") &&
    checks.failed.length > 0 &&
    checks.pending.length === 0 &&
    job.status.ciSentFor !== pr.headSha &&
    sendBacks.ci < MAX_CI_FIXES
  ) {
    job = await source.moveStage(job, "implementing", `CI failed on PR #${number}: ${checks.failed.join(", ")}`, {
      ciSentFor: pr.headSha,
      sendBacks: { ...sendBacks, ci: sendBacks.ci + 1 },
    });
    await executor.resume(
      job,
      `CI failed on PR #${number} at ${sha}: ${checks.failed.join(", ")}. Read the failing runs with \`gh pr checks ${number}\` and \`gh run view --log-failed\`, fix the cause, verify, push, and report \`pr\` again. Don't wait for CI yourself; the factory watches it.`,
    );
    return { job, decision: { kind: "wait", approved: false, reasons: [`CI failed; sent back to the agent (${sendBacks.ci + 1} of ${MAX_CI_FIXES})`] } };
  }

  switch (decision.kind) {
    case "merged":
      job = await source.moveStage(job, "done", `PR #${number} merged`);
      job = await releaseBox(executor, source, job);
      break;
    case "closed":
      job = await source.moveStage(job, "stopped", `PR #${number} was closed without merging`);
      job = await releaseBox(executor, source, job);
      break;
    case "changes": {
      if (!mayResume) break;
      const note = changesNote(await gh.comments(repo, job.issue.number), owners);
      await gh.setLabels(repo, job.issue.number, withoutAction(job.issue.labels));
      job = await source.moveStage({ ...job, issue: { ...job.issue, labels: withoutAction(job.issue.labels) } }, "implementing", "The owner requested changes");
      await executor.resume(job, `The owner reviewed PR #${number} and asked for changes:\n\n${note}\n\nMake them on the same branch, push, check the PR still follows the rules, and report \`pr\` again.`);
      break;
    }
    case "conflict":
      if (!mayResume) break;
      if (sendBacks.conflict >= MAX_SEND_BACKS) {
        job = await source.fail(job, `PR #${number} still conflicts with \`${pr.baseBranch}\` after ${MAX_SEND_BACKS} tries to resolve it. Resolve it by hand, or retry for a fresh attempt.`);
        break;
      }
      job = await source.moveStage(job, "implementing", `PR #${number} conflicts with ${pr.baseBranch}`, { sendBacks: { ...sendBacks, conflict: sendBacks.conflict + 1 } });
      await executor.resume(
        job,
        `\`${pr.baseBranch}\` moved and PR #${number} now conflicts with it. Fetch, merge \`origin/${pr.baseBranch}\` into your branch (don't rebase or force-push), resolve the conflicts, run the checks again, push, and report \`pr\` again.`,
      );
      break;
    case "merge": {
      let mergeSha: string;
      try {
        mergeSha = await gh.mergePull(repo, number, { sha: pr.headSha, title: `${pr.title} (#${number})` });
      } catch (error) {
        await source.note(job, `merge-error:${sha}`, `The factory couldn't merge PR #${number}: ${(error as Error).message}`);
        break;
      }
      const labels = withoutAction(job.issue.labels);
      await gh.setLabels(repo, job.issue.number, labels);
      job = await source.moveStage(
        { ...job, issue: { ...job.issue, labels } },
        "done",
        decision.why === "approved" ? `Merged PR #${number} as the owner approved` : `Merged PR #${number}: every merge condition held`,
        { merged: { sha: mergeSha, base: pr.baseBranch, at: now.toISOString(), reverted: false, watchEnded: false } },
      );
      job = await releaseBox(executor, source, job);
      break;
    }
    case "wait":
      // Only broken checks need saying; time fixes the rest.
      if (decision.approved && decision.reasons.some((r) => r.startsWith("checks failing")))
        await source.note(job, `blocked:${sha}`, `Merge approved, but PR #${number} can't merge yet:\n\n${decision.reasons.map((r) => `- ${r}`).join("\n")}\n\nThe factory merges it once this clears.`);
      break;
    case "handover":
      if (decision.trial)
        await source.note(
          job,
          `trial:${sha}`,
          decision.wouldMerge
            ? `Trial: in "merge when confident" mode the factory would have merged PR #${number} now.`
            : `Trial: in "merge when confident" mode the factory would have handed PR #${number} over because:\n\n${decision.reasons.map((r) => `- ${r}`).join("\n")}`,
        );
      else if (settings.mode === "confident")
        await source.note(job, `handover:${sha}`, `PR #${number} is yours to review. The factory didn't merge it because:\n\n${decision.reasons.map((r) => `- ${r}`).join("\n")}${job.status?.assessment?.decision ? `\n\n${renderDecision(job.status.assessment.decision)}` : ""}`);
      break;
  }
  return { job, decision };
}

/** The owner's latest "Changes requested" comment from the panel, or a pointer to the PR review. */
export function changesNote(comments: readonly Comment[], owners: readonly string[]): string {
  const lower = owners.map((o) => o.toLowerCase());
  const found = [...comments].reverse().find((c) => !c.isBot && lower.includes(c.author.toLowerCase()) && /^changes requested:/i.test(c.body.trim()));
  return found ? found.body.trim().replace(/^changes requested:\s*/i, "") : "No note was left. Read the owner's review comments on the PR with `gh pr view --comments`.";
}
