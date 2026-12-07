import { TRIGGER_LABEL } from "@factory/shared";
import type { GitHubPort, RepoRef } from "./github/port";

// A GitHub issue form for factory jobs. It asks for what triage needs (the problem, numbered
// acceptance criteria, where to look), so jobs start with fewer questions back.

export const ISSUE_FORM_PATH = ".github/ISSUE_TEMPLATE/factory.yml";
export const ISSUE_FORM_BRANCH = "chore/factory-issue-form";

export const ISSUE_FORM = `name: Factory job
description: Work for the software factory. It triages, builds and opens a PR.
labels: ["${TRIGGER_LABEL}"]
body:
  - type: dropdown
    id: kind
    attributes:
      label: Kind
      options:
        - Bug
        - Feature
        - Chore
    validations:
      required: true
  - type: textarea
    id: problem
    attributes:
      label: What should change
      description: The problem or the outcome you want, and why. Not how to build it.
    validations:
      required: true
  - type: textarea
    id: acceptance
    attributes:
      label: Acceptance criteria
      description: One per line, each something that can be checked. Verifying checks every one before the PR is merged.
      placeholder: |
        1. Exporting a report downloads a CSV with one row per order
        2. Dates are in ISO 8601
    validations:
      required: true
  - type: textarea
    id: pointers
    attributes:
      label: Where to look (optional)
      description: Files, pages, screenshots, links or earlier issues that help.
`;

export type IssueFormResult = { kind: "exists" } | { kind: "pending"; url: string } | { kind: "opened"; url: string };

/** Opens a PR adding the issue form to the repo, unless it is already there or already proposed. */
export async function proposeIssueForm(gh: GitHubPort, repo: RepoRef): Promise<IssueFormResult> {
  if (await gh.fileExists(repo, ISSUE_FORM_PATH)) return { kind: "exists" };
  const base = `https://github.com/${repo.owner}/${repo.repo}`;
  if (await gh.branchSha(repo, ISSUE_FORM_BRANCH)) return { kind: "pending", url: `${base}/pulls?q=is%3Apr+head%3A${ISSUE_FORM_BRANCH}` };
  await gh.putFile(repo, { branch: ISSUE_FORM_BRANCH, path: ISSUE_FORM_PATH, content: new TextEncoder().encode(ISSUE_FORM), message: "chore: add a factory issue form" });
  const number = await gh.createPull(repo, {
    title: "chore: add a factory issue form",
    body: `Adds a **Factory job** issue form. Issues filed with it get the \`${TRIGGER_LABEL}\` label and ask for the problem, acceptance criteria and where to look, so the factory starts with what it needs.`,
    head: ISSUE_FORM_BRANCH,
    base: await gh.defaultBranch(repo),
  });
  return { kind: "opened", url: `${base}/pull/${number}` };
}
