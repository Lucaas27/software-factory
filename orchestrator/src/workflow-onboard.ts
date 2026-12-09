import type { GitHubPort, RepoRef } from "./github/port";

// Workflows the factory needs in an enabled repo. A repo that lacks one gets a PR adding it, the
// same way the issue form does. Only the Dependabot auto-merge workflow is added here: a CI
// workflow depends on the repo's own commands, so the setup recipe covers that instead.

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const DEPENDABOT_AUTOMERGE_PATH = ".github/workflows/dependabot-automerge.yml";
export const WORKFLOW_BRANCH = "chore/factory-workflows";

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
    - cron: "*/15 * * * *"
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
            gh pr merge "$pr" --repo "$REPO" --squash --match-head-commit "$head_sha" || echo "PR #$pr: merge failed, the next sweep retries"
          done
`;

export type WorkflowsResult =
  | { kind: "exists" }
  | { kind: "no-ci" }
  | { kind: "pending"; url: string }
  | { kind: "opened"; url: string };

/**
 * Opens a PR adding the Dependabot auto-merge workflow, unless it is already on the default branch,
 * already proposed, or the repo has no CI workflow for it to wait on.
 */
export async function proposeWorkflows(gh: GitHubPort, repo: RepoRef): Promise<WorkflowsResult> {
  if (await gh.fileExists(repo, DEPENDABOT_AUTOMERGE_PATH)) return { kind: "exists" };
  // Auto-merge waits for a workflow named CI, so a repo without one would never merge anything.
  if (!(await gh.fileExists(repo, CI_WORKFLOW_PATH))) return { kind: "no-ci" };
  const base = `https://github.com/${repo.owner}/${repo.repo}`;
  if (await gh.branchSha(repo, WORKFLOW_BRANCH)) return { kind: "pending", url: `${base}/pulls?q=is%3Apr+head%3A${WORKFLOW_BRANCH}` };
  await gh.putFile(repo, {
    branch: WORKFLOW_BRANCH,
    path: DEPENDABOT_AUTOMERGE_PATH,
    content: new TextEncoder().encode(DEPENDABOT_AUTOMERGE),
    message: "ci: add Dependabot auto-merge workflow",
  });
  const number = await gh.createPull(repo, {
    title: "ci: add Dependabot auto-merge workflow",
    body: `Adds a workflow that squash-merges Dependabot PRs once their CI run is green. Major version bumps are left for manual review, and the workflow can be switched to merge them with \`AUTO_MERGE_MAJOR\`.`,
    head: WORKFLOW_BRANCH,
    base: await gh.defaultBranch(repo),
  });
  return { kind: "opened", url: `${base}/pull/${number}` };
}
