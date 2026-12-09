import "server-only";
import { FINAL_STAGES, STAGES, isStatusComment, parseStatus, stageOf, waitingForClaim, type Stage, type Status } from "@factory/shared";
import { hasAnswer, type JobView } from "./inbox";
import { owners } from "./config";
export { inbox, needsOwner, type InboxItem, type JobView } from "./inbox";
import { repoKey, type Issue, type RepoRef } from "@factory/orchestrator/github/port";
import { appGitHub, installedRepos, settings as loadSettings } from "./github";
import { blockersFor } from "./blocked";

// Everything the panel shows is read from GitHub: issues with a factory stage label and their
// hidden status comments, plus settings from the panel config.

const WINDOW_DAYS = 30;

export async function repos(): Promise<RepoRef[]> {
  const [settings, all] = await Promise.all([loadSettings(), installedRepos()]);
  return all.filter((r) => settings.repos[repoKey(r)]?.enabled === true);
}

export async function loadJobs(filterRepo?: string, windowDays = WINDOW_DAYS): Promise<JobView[]> {
  const gh = await appGitHub();
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();
  const all = (await repos()).filter((r) => !filterRepo || repoKey(r) === filterRepo);
  const issues = (await Promise.all(all.map((r) => gh.recentIssues(r, since)))).flat().filter((i) => viewStage(i) !== null);
  const blockers = await blockersFor(gh, issues.filter((i) => viewStage(i) === "queued"));
  return Promise.all(issues.map(async (issue) => toView(issue, await statusFor(issue.repo, issue.number), blockers.get(`${repoKey(issue.repo)}#${issue.number}`))));
}

export async function loadJob(repo: RepoRef, number: number): Promise<JobView | null> {
  const [issue, status] = await Promise.all([(await appGitHub()).issue(repo, number), statusFor(repo, number)]);
  if (!viewStage(issue)) return null;
  const blockers = viewStage(issue) === "queued" ? await blockersFor(await appGitHub(), [issue]) : new Map<string, string[]>();
  return toView(issue, status, blockers.get(`${repoKey(repo)}#${number}`));
}

export const isLive = (stage: Stage) => !FINAL_STAGES.includes(stage);
export const STAGE_ORDER: readonly Stage[] = STAGES;

function stageSafe(issue: Issue): Stage | null {
  try {
    return stageOf(issue.labels);
  } catch {
    return null;
  }
}

/**
 * The stage the panel shows for an issue. A queued issue the factory hasn't claimed yet has no
 * stage label, so it reads as queued; only open ones, so closed issues aren't listed as waiting.
 */
function viewStage(issue: Issue): Stage | null {
  const stage = stageSafe(issue);
  if (stage !== null) return stage;
  return issue.state === "open" && waitingForClaim(issue.labels) ? "queued" : null;
}

type Found = { status: Status | null; answered: boolean };

async function statusFor(repo: RepoRef, number: number): Promise<Found> {
  const comments = await (await appGitHub()).comments(repo, number);
  const c = comments.find((x) => x.isBot && isStatusComment(x.body));
  const status = c ? parseStatus(c.body) : null;
  return { status, answered: hasAnswer(status, comments, owners()) };
}

function toView(issue: Issue, { status, answered }: Found, blockedBy?: string[]): JobView {
  return {
    key: `${repoKey(issue.repo)}#${issue.number}`,
    repo: repoKey(issue.repo),
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state,
    stage: viewStage(issue)!,
    labels: issue.labels,
    body: issue.body,
    status,
    updatedAt: issue.updatedAt,
    spendUsd: Object.values(status?.spend ?? {}).reduce((s, u) => s + u.costUsd, 0),
    answered,
    ...(blockedBy?.length ? { blockedBy } : {}),
  };
}
