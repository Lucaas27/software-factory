import "server-only";
import { FINAL_STAGES, STAGES, isStatusComment, parseStatus, stageOf, type Stage, type Status } from "@factory/shared";
import type { JobView } from "./inbox";
export { inbox, type InboxItem, type JobView } from "./inbox";
import { repoKey, type Issue, type RepoRef } from "@factory/orchestrator/github/port";
import { appGitHub, control } from "./github";

// Everything the panel shows is read from GitHub: issues with a factory stage label and their
// hidden status comments, plus settings and heartbeats from the control issue.

const WINDOW_DAYS = 30;

export async function repos(): Promise<RepoRef[]> {
  const settings = await (await control()).settings();
  return (await (await appGitHub()).repos()).filter((r) => settings.repos[repoKey(r)]?.enabled !== false);
}

export async function loadJobs(filterRepo?: string): Promise<JobView[]> {
  const gh = await appGitHub();
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const all = (await repos()).filter((r) => !filterRepo || repoKey(r) === filterRepo);
  const issues = (await Promise.all(all.map((r) => gh.recentIssues(r, since)))).flat().filter((i) => stageSafe(i) !== null);
  return Promise.all(issues.map(async (issue) => toView(issue, await statusOf(issue))));
}

export async function loadJob(repo: RepoRef, number: number): Promise<JobView | null> {
  const issue = await (await appGitHub()).issue(repo, number);
  return stageSafe(issue) ? toView(issue, await statusOf(issue)) : null;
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

async function statusOf(issue: Issue): Promise<Status | null> {
  const c = (await (await appGitHub()).comments(issue.repo, issue.number)).find((x) => x.isBot && isStatusComment(x.body));
  return c ? parseStatus(c.body) : null;
}

function toView(issue: Issue, status: Status | null): JobView {
  return {
    key: `${repoKey(issue.repo)}#${issue.number}`,
    repo: repoKey(issue.repo),
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state,
    stage: stageSafe(issue)!,
    labels: issue.labels,
    status,
    updatedAt: issue.updatedAt,
    spendUsd: Object.values(status?.spend ?? {}).reduce((s, u) => s + u.costUsd, 0),
  };
}
