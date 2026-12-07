import { readFileSync } from "node:fs";
import { join } from "node:path";
import { slugify } from "@factory/shared";
import type { Job } from "./source/issues";

export const PLAYBOOK_PATH = join(import.meta.dir, "..", "..", "playbooks", "factory.md");
export const playbook = () => readFileSync(PLAYBOOK_PATH, "utf8");

/** The first message of a run: the issue and what this attempt must be called. */
export function firstPrompt(job: Job, note?: string): string {
  const { issue, status } = job;
  const suffix = status.attempt > 1 ? `-a${status.attempt}` : "";
  return [
    `Work GitHub issue #${issue.number} in ${issue.repo.owner}/${issue.repo.repo}, following the factory playbook in your system prompt.`,
    "",
    `Branch: \`<type>/${issue.number}-${slugify(issue.title)}${suffix}\`, where <type> is the Conventional Commit type you decide at triage.`,
    status.attempt > 1 ? `This is attempt ${status.attempt}. Earlier attempts failed or were stopped; start fresh from the default branch.` : null,
    note ? `\nThe owner's note for this attempt:\n\n${note}` : null,
    "",
    `Issue: ${issue.url}`,
    `Title: ${issue.title}`,
    "",
    issue.body.trim() || "(no description)",
  ]
    .filter((l) => l !== null)
    .join("\n");
}
