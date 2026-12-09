import { ACTION_LABELS, decisionOf, isStatusComment, type Stage, type Status } from "@factory/shared";
import type { Comment } from "@factory/orchestrator/github/port";

export type JobView = {
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  stage: Stage;
  labels: string[];
  /** The issue's text as the snapshot has it. Absent while its details are not loaded yet. */
  body?: string;
  status: Status | null;
  updatedAt: string;
  spendUsd: number;
  /** The owner has answered the open question; the agent picks the answer up on its next pass. */
  answered: boolean;
  /** Open dependencies holding a queued job back, as `#12` or `owner/repo#12`. Absent when none. */
  blockedBy?: string[];
};

/** Whether an owner replied after the question, the way the orchestrator reads replies. */
export function hasAnswer(status: Status | null, comments: readonly Comment[], owners: readonly string[]): boolean {
  if (!status?.question) return false;
  const after = status.lastReplyId ?? 0;
  return comments.some((c) => c.id > after && !c.isBot && owners.includes(c.author.toLowerCase()) && !isStatusComment(c.body));
}

export type InboxItem =
  | { kind: "question"; job: JobView; question: string; answered: boolean }
  | { kind: "review"; job: JobView; reason: string }
  | { kind: "failure"; job: JobView; reason: string };

export function inbox(jobs: readonly JobView[], mergeModes: Record<string, string>): InboxItem[] {
  const items: InboxItem[] = [];
  for (const job of jobs) {
    if (job.state === "closed") continue;
    if (job.stage === "waiting" && job.status?.question) items.push({ kind: "question", job, question: job.status.question, answered: job.answered });
    if (job.stage === "pr" && !job.labels.includes(ACTION_LABELS.mergeApproved)) {
      const a = job.status?.assessment;
      const auto = mergeModes[job.repo] === "confident" && a?.recommendation === "merge" && a.confident && !job.labels.includes("merge:handover");
      if (!auto) items.push({ kind: "review", job, reason: a ? decisionOf(a).why : "Ready for your review." });
    }
    if (job.stage === "failed" && !job.labels.includes(ACTION_LABELS.dismissed) && !job.labels.includes(ACTION_LABELS.retry)) {
      items.push({ kind: "failure", job, reason: job.status?.timeline.at(-1)?.summary || "The run failed." });
    }
  }
  return items.sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt));
}


/** The items that still need the owner: an answered question only waits for the agent. */
export const needsOwner = (items: readonly InboxItem[]) => items.filter((i) => !(i.kind === "question" && i.answered));
