import "server-only";
import { IDEA_LABEL, stageOf, TRIGGER_LABEL, type Stage } from "@factory/shared";
import { conversation, createdIssues, needsReply, proposedBacklog, type BacklogItem, type Message } from "@factory/orchestrator/ideas";
import type { RepoRef } from "@factory/orchestrator/github/port";
import { owners } from "./config";
import { appGitHub } from "./github";
import { repos } from "./jobs";

// Ideas discussed with the product manager, read from the webhook-fed snapshot like jobs are.

export type IdeaState = "thinking" | "yours" | "backlog" | "built";
export type IdeaSummary = { repo: string; number: number; title: string; state: IdeaState; updatedAt: string };
export type BacklogIssue = { number: number; title: string; stage: Stage | null; building: boolean; open: boolean };
export type IdeaView = IdeaSummary & { url: string; messages: Message[]; proposed: BacklogItem[] | null; created: BacklogIssue[]; open: boolean };

const stageSafe = (labels: string[]) => {
  try {
    return stageOf(labels);
  } catch {
    return null;
  }
};

function stateOf(thinking: boolean, proposed: boolean, created: number): IdeaState {
  if (thinking) return "thinking";
  if (proposed) return "backlog";
  return created > 0 ? "built" : "yours";
}

export async function listIdeas(): Promise<IdeaSummary[]> {
  const gh = await appGitHub();
  const out: IdeaSummary[] = [];
  for (const repo of await repos()) {
    for (const issue of await gh.issuesWithLabel(repo, IDEA_LABEL)) {
      const comments = await gh.comments(repo, issue.number);
      out.push({ repo: `${repo.owner}/${repo.repo}`, number: issue.number, title: issue.title, state: stateOf(needsReply(issue, comments, owners()), Boolean(proposedBacklog(comments)), createdIssues(comments).length), updatedAt: issue.updatedAt });
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadIdea(repo: RepoRef, number: number): Promise<IdeaView | null> {
  const gh = await appGitHub();
  const issue = await gh.issue(repo, number).catch(() => null);
  if (!issue || !issue.labels.includes(IDEA_LABEL)) return null;
  const comments = await gh.comments(repo, number);
  const proposed = proposedBacklog(comments)?.items ?? null;
  const numbers = createdIssues(comments);
  const created = await Promise.all(
    numbers.map(async (n) => {
      const i = await gh.issue(repo, n);
      return { number: n, title: i.title, stage: stageSafe(i.labels), building: i.labels.includes(TRIGGER_LABEL), open: i.state === "open" };
    }),
  );
  return {
    repo: `${repo.owner}/${repo.repo}`,
    number,
    title: issue.title,
    url: issue.url,
    open: issue.state === "open",
    updatedAt: issue.updatedAt,
    state: stateOf(needsReply(issue, comments, owners()), Boolean(proposed), numbers.length),
    messages: conversation(issue, comments),
    proposed,
    created,
  };
}
