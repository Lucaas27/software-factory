import { slugify, type AttemptSummary } from "@factory/shared";
// Imported as text so the single-file orchestrator bundle carries the playbook with it.
import playbookText from "../../playbooks/factory.md" with { type: "text" };
import type { Job } from "./source/issues";

export const playbook = () => playbookText;

/** The first message of a run: the issue and what this attempt must be called. */
export function firstPrompt(job: Job, note?: string): string {
  const { issue, status } = job;
  const suffix = status.attempt > 1 ? `-a${status.attempt}` : "";
  return [
    `Work GitHub issue #${issue.number} in ${issue.repo.owner}/${issue.repo.repo}, following the factory playbook in your system prompt.`,
    "",
    `Branch: \`<type>/${issue.number}-${slugify(issue.title)}${suffix}\`, where <type> is the Conventional Commit type you decide at triage.`,
    status.attempt > 1 ? `This is attempt ${status.attempt}. Earlier attempts failed or were stopped. Start your branch fresh from the default branch, but learn from them (below).` : null,
    "Before triage, read `.factory/notes.md` if the repo has it: what earlier factory runs learned about this repo.",
    note ? `\nThe owner's note for this attempt:\n\n${note}` : null,
    status.history.length ? `\n${earlierAttempts(status.history)}` : null,
    "",
    `Issue: ${issue.url}`,
    `Title: ${issue.title}`,
    "",
    issue.body.trim() || "(no description)",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** What the earlier attempts did, so a retry neither starts blind nor repeats a dead end. */
export function earlierAttempts(history: readonly AttemptSummary[]): string {
  const parts = ["## Earlier attempts", "", "Don't repeat what failed. Reuse what worked: an earlier branch may still be on origin (`git fetch origin <branch>`, then `git log` and `git diff` against the default branch)."];
  for (const h of history) {
    parts.push("", `### Attempt ${h.attempt}: ended in ${h.ended}`);
    if (h.reason) parts.push(`Why: ${h.reason}`);
    if (h.branch) parts.push(`Branch: \`${h.branch}\`${h.pr ? `, PR #${h.pr}` : ""}`);
    if (h.unmet.length) parts.push("Unmet acceptance criteria:", ...h.unmet.map((u) => `- ${u}`));
    if (h.steps.length) parts.push("What it reported:", ...h.steps.map((s) => `- ${s}`));
  }
  return parts.join("\n");
}
