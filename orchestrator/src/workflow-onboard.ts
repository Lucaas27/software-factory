import { TRIGGER_LABEL } from "@factory/shared";
import type { GitHubPort, RepoRef } from "./github/port";

// The release workflow runs `bunx semantic-release`, so the repo needs the package as a dev
// dependency. A direct package.json edit can't keep bun.lock in step (CI installs with
// --frozen-lockfile), so a factory job adds it and opens its own PR. Filed once per repo.
export const RELEASE_DEP_ISSUE_TITLE = "chore: add semantic-release for the release workflow";
export const RELEASE_DEP_ISSUE_BODY = `The release workflow runs \`bunx semantic-release\`, so this repo needs \`semantic-release\` as a dev dependency.

### Acceptance criteria

1. \`package.json\` lists \`semantic-release\` in \`devDependencies\` (version \`^24.2.7\`, the version the factory's own repo uses). If it is already listed, change nothing and say so.
2. \`bun.lock\` is updated to match, so \`bun install --frozen-lockfile\` passes in CI.
3. Nothing else in the repo changes.
`;

async function fileReleaseDependencyJob(gh: GitHubPort, repo: RepoRef) {
  if (await gh.findIssueByTitle(repo, RELEASE_DEP_ISSUE_TITLE)) return;
  await gh.createIssue(repo, { title: RELEASE_DEP_ISSUE_TITLE, body: RELEASE_DEP_ISSUE_BODY, labels: [TRIGGER_LABEL] });
}

// Workflows the factory needs in an enabled repo. A repo that lacks one gets a PR adding it, the
// same way the issue form does. A CI workflow depends on the repo's own commands, so the setup
// recipe covers that instead. Auto-merge and release only fit a repo with CI. Release comes with a
// default semantic-release config when the repo has none.

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const RELEASERC_PATH = ".releaserc.json";
export const DEPENDABOT_AUTOMERGE_PATH = ".github/workflows/dependabot-automerge.yml";
export const RELEASE_PATH = ".github/workflows/release.yml";
export const WORKFLOW_BRANCH = "chore/factory-workflows";

// Must match the repo's own copy of this file; orchestrator/test/workflow-onboard.test.ts checks that.
export const RELEASE_WORKFLOW = `name: Release
on:
  workflow_run:
    workflows: [CI]
    types: [completed]
    branches: [main]
permissions:
  contents: write
  issues: write
  pull-requests: write
jobs:
  release:
    if: github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          ref: \${{ github.event.workflow_run.head_sha }}
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.4.4
      - run: bun install --frozen-lockfile
      - run: bunx semantic-release
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
`;

// Must match the repo's own copy of this file; orchestrator/test/workflow-onboard.test.ts checks that.
export const DEPENDABOT_AUTOMERGE = `name: Dependabot auto-merge
# Squash-merges Dependabot PRs once the CI workflow has passed on their current head commit.
# It runs on a schedule and sweeps the open Dependabot PRs. It used to wait on workflow_run, but
# GitHub never started that trigger for Dependabot's CI runs (none of the green ones did), so
# nothing merged. A schedule does not depend on that event.
# It waits for CI itself instead of relying on required checks, because branch protection and
# "auto-merge" are not available for private repos on the free plan.
# Nothing from the PR is checked out or executed here; the token only reads PR metadata and merges.
on:
  schedule:
    # Once a day at 06:00 UTC (06:00 in London in winter).
    - cron: "0 6 * * *"
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
  actions: read
env:
  # Switch for semver-major bumps of packages. Flip to "true" to merge them too when CI is green.
  # GitHub Actions bumps are always merged, even majors (they are mostly Node runtime bumps).
  AUTO_MERGE_MAJOR: "false"
concurrency:
  group: dependabot-automerge
  cancel-in-progress: false
jobs:
  sweep:
    runs-on: ubuntu-latest
    steps:
      - name: Merge Dependabot PRs whose CI is green
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          REPO: \${{ github.repository }}
        run: |
          set -uo pipefail
          prs=$(gh api --paginate "repos/$REPO/pulls?state=open&per_page=100" -q '.[] | select(.user.login == "dependabot[bot]") | .number')
          if [ -z "$prs" ]; then echo "No open Dependabot PRs"; exit 0; fi
          for pr in $prs; do
            head_sha=$(gh api "repos/$REPO/pulls/$pr" -q .head.sha) || { echo "PR #$pr: could not read the head"; continue; }
            # The newest CI run for this exact commit. Null (still running, or never ran) counts as not green yet.
            ci=$(gh api "repos/$REPO/actions/runs?head_sha=$head_sha&event=pull_request&per_page=100" -q '[.workflow_runs[] | select(.name == "CI")] | .[0].conclusion // "none"') || ci="none"
            if [ "$ci" != "success" ]; then echo "PR #$pr: CI is $ci, waiting"; continue; fi

            # Dependabot writes \`update-type: version-update:semver-<level>\` into its commit messages.
            types=$(gh api --paginate "repos/$REPO/pulls/$pr/commits" -q '.[].commit.message' | grep -oE 'update-type: version-update:semver-[a-z]+' | sort -u || true)
            echo "PR #$pr update types: \${types:-none found}"
            if [ -z "$types" ]; then echo "PR #$pr: could not read the update type, leaving for review"; continue; fi
            branch=$(gh api "repos/$REPO/pulls/$pr" -q .head.ref)
            if grep -q 'semver-major' <<<"$types" && [[ "$branch" != dependabot/github_actions/* ]] && [ "$AUTO_MERGE_MAJOR" != "true" ]; then
              # One comment per PR, not one per sweep.
              comments=$(gh api --paginate "repos/$REPO/issues/$pr/comments" -q '.[].body') || comments=""
              if ! grep -q 'left for manual review' <<<"$comments"; then
                gh pr comment "$pr" --repo "$REPO" --body "Major update with green CI: left for manual review (set \\\`AUTO_MERGE_MAJOR\\\` in \\\`.github/workflows/dependabot-automerge.yml\\\` to merge these too)."
              fi
              continue
            fi
            # --match-head-commit: only merge the commit CI actually tested.
            gh pr merge "$pr" --repo "$REPO" --squash --delete-branch --match-head-commit "$head_sha" || echo "PR #$pr: merge failed, the next sweep retries"
          done
`;

// The semantic-release config the release workflow reads. Must match the repo's own .releaserc.json.
export const RELEASERC_JSON = `{
  "branches": ["main"],
  "plugins": [
    "@semantic-release/commit-analyzer",
    "@semantic-release/release-notes-generator",
    "@semantic-release/github"
  ]
}
`;

export type WorkflowsResult =
  | { kind: "exists" }
  | { kind: "no-ci" }
  | { kind: "pending"; url: string }
  | { kind: "opened"; url: string; paths: string[] };

/**
 * Opens one PR adding the factory's missing workflows: Dependabot auto-merge (needs CI) and release
 * (needs CI and a semantic-release config). Nothing is added when they are already on the default
 * branch, when a PR for them is already open, or when the repo lacks CI.
 */
export async function proposeWorkflows(gh: GitHubPort, repo: RepoRef): Promise<WorkflowsResult> {
  // Both workflows wait on a workflow named CI, so a repo without one would never run them.
  if (!(await gh.fileExists(repo, CI_WORKFLOW_PATH))) return { kind: "no-ci" };
  const missing: { path: string; content: string; title: string }[] = [];
  if (!(await gh.fileExists(repo, DEPENDABOT_AUTOMERGE_PATH)))
    missing.push({ path: DEPENDABOT_AUTOMERGE_PATH, content: DEPENDABOT_AUTOMERGE, title: "Dependabot auto-merge workflow" });
  if (!(await gh.fileExists(repo, RELEASE_PATH))) {
    missing.push({ path: RELEASE_PATH, content: RELEASE_WORKFLOW, title: "release workflow" });
    // The release workflow needs its config; a repo that has none gets the default one in the same PR.
    if (!(await gh.fileExists(repo, RELEASERC_PATH))) missing.push({ path: RELEASERC_PATH, content: RELEASERC_JSON, title: "semantic-release config" });
  }
  if (missing.length === 0) return { kind: "exists" };

  const base = `https://github.com/${repo.owner}/${repo.repo}`;
  if (await gh.branchSha(repo, WORKFLOW_BRANCH)) return { kind: "pending", url: `${base}/pulls?q=is%3Apr+head%3A${WORKFLOW_BRANCH}` };
  const title = "ci: add the factory's missing workflows";
  for (const file of missing) {
    await gh.putFile(repo, {
      branch: WORKFLOW_BRANCH,
      path: file.path,
      content: new TextEncoder().encode(file.content),
      message: `ci: add ${file.title}`,
    });
  }
  const number = await gh.createPull(repo, {
    title,
    body: `Adds ${missing.map((file) => `the ${file.title} (\`${file.path}\`)`).join(" and ")}. Auto-merge squash-merges Dependabot PRs once their CI run is green, and major bumps stay for manual review (\`AUTO_MERGE_MAJOR\`). Release runs semantic-release on main after CI passes.`,
    head: WORKFLOW_BRANCH,
    base: await gh.defaultBranch(repo),
  });
  if (missing.some((file) => file.path === RELEASE_PATH)) await fileReleaseDependencyJob(gh, repo);
  return { kind: "opened", url: `${base}/pull/${number}`, paths: missing.map((file) => file.path) };
}
