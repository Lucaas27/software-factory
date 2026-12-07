import { ACTION_LABELS, type Stage, type Status } from "@factory/shared";

export type JobView = {
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  stage: Stage;
  labels: string[];
  status: Status | null;
  updatedAt: string;
  spendUsd: number;
};

export type InboxItem =
  | { kind: "question"; job: JobView; question: string }
  | { kind: "review"; job: JobView; reason: string }
  | { kind: "failure"; job: JobView; reason: string };

export function inbox(jobs: readonly JobView[], mergeModes: Record<string, string>): InboxItem[] {
  const items: InboxItem[] = [];
  for (const job of jobs) {
    if (job.state === "closed") continue;
    if (job.stage === "waiting" && job.status?.question) items.push({ kind: "question", job, question: job.status.question });
    if (job.stage === "pr" && !job.labels.includes(ACTION_LABELS.mergeApproved)) {
      const a = job.status?.assessment;
      const auto = mergeModes[job.repo] === "confident" && a?.recommendation === "merge" && a.confident && !job.labels.includes("merge:handover");
      if (!auto) items.push({ kind: "review", job, reason: a?.confident === false ? (a.reason ?? "The agent isn't confident.") : "Ready for your review." });
    }
    if (job.stage === "failed" && !job.labels.includes(ACTION_LABELS.dismissed) && !job.labels.includes(ACTION_LABELS.retry)) {
      items.push({ kind: "failure", job, reason: job.status?.timeline.at(-1)?.summary || "The run failed." });
    }
  }
  return items.sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt));
}

