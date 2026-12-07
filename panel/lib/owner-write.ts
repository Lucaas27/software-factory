import type { Comment, Issue, RepoRef } from "@factory/orchestrator/github/port";
import type { Snapshot } from "./snapshot";

type Writer = {
  issue(repo: RepoRef, number: number): Promise<Issue>;
  setLabels(repo: RepoRef, number: number, labels: string[]): Promise<void>;
  createComment(repo: RepoRef, number: number, body: string): Promise<Comment>;
};

/**
 * The owner's answer or decision on a job: an optional comment, then the new labels. The comment
 * goes first so the orchestrator never sees the label without it. Both writes are recorded in the
 * snapshot straight away, so the page that re-renders after the action already shows them instead
 * of waiting for GitHub's webhook.
 */
export async function ownerWrite(
  gh: Writer,
  snapshot: Pick<Snapshot, "upsertIssue" | "upsertComment">,
  repo: RepoRef,
  number: number,
  change: (labels: string[]) => string[],
  comment?: string,
  now: () => Date = () => new Date(),
): Promise<Issue> {
  // Reading the issue doesn't depend on the comment, so the two round trips overlap.
  const [issue, posted] = await Promise.all([gh.issue(repo, number), comment ? gh.createComment(repo, number, comment) : null]);
  const labels = [...new Set(change(issue.labels))];
  const changed = labels.length !== issue.labels.length || labels.some((l, i) => l !== issue.labels[i]);
  if (changed) await gh.setLabels(repo, number, labels);
  const next = { ...issue, labels, updatedAt: now().toISOString() };
  await Promise.all([snapshot.upsertIssue(next), posted ? snapshot.upsertComment(repo, number, posted) : null]);
  return next;
}
