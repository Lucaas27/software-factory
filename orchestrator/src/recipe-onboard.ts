import { TRIGGER_LABEL } from "@factory/shared";
import type { GitHubPort, RepoRef } from "./github/port";
import { RECIPE_PATH } from "./recipe";

// When a repo is enabled and has no `.factory/setup.json`, the factory files a job to write one,
// so every later job (on any machine, or in a Box) starts with the repo's toolchain installed and
// `verify` runs the repo's own checks. The job goes through the normal pipeline and ends in a PR.

export const RECIPE_ISSUE_TITLE = "chore: add factory setup recipe";

export const RECIPE_ISSUE_BODY = `The software factory has no setup recipe for this repo yet. Write \`${RECIPE_PATH}\` so every factory job starts ready to work and \`verify\` runs the right checks.

The factory runs \`setup\` in the job's workspace before the agent starts: on the owner's machines (macOS, Linux x64) and in Upstash Boxes and an Oracle VPS (Linux arm64, Debian or Oracle Linux, with sudo in a Box only). It puts \`path\` in front of \`PATH\` for the setup, the agent and \`verify\`.

\`\`\`json
{
  "setup": ["bash scripts/factory-setup.sh"],
  "path": ["~/.cache/factory/<tool>-<version>/bin"],
  "checks": ["<lint>", { "name": "tests", "run": "<test command>" }]
}
\`\`\`

### Acceptance criteria

1. \`${RECIPE_PATH}\` exists with \`setup\`, \`path\` (when a toolchain is installed) and \`checks\`.
2. The checks mirror what CI runs (\`.github/workflows\`), or the lint, typecheck, test and build commands the repo documents when there is no CI. They don't write tracked files.
3. Setup installs what the checks need that a plain machine lacks (a language SDK, dependencies), pinned to the version CI uses. Toolchains go under \`~/.cache/factory/\` so the next job on the same machine reuses them. It is idempotent, needs no secrets, finishes in under 9 minutes on a fresh Box, and works on Linux arm64 and x64 and on macOS. When it needs a script, the script lives in the repo (such as \`scripts/factory-setup.sh\`).
4. This job runs before the recipe exists, so run the setup commands yourself (with \`path\` exported), then call \`verify\`: it reads the new recipe's checks at HEAD, and they pass.
5. Nothing else in the repo changes.
`;

export type RecipeIssueResult = { kind: "exists" } | { kind: "empty" } | { kind: "filed-before"; url: string } | { kind: "filed"; url: string };

/** Files the setup-recipe job for a repo that has code but no recipe, once: never twice, even after it was closed. */
export async function proposeSetupRecipe(gh: GitHubPort, repo: RepoRef): Promise<RecipeIssueResult> {
  if (await gh.fileExists(repo, RECIPE_PATH)) return { kind: "exists" };
  // A new, empty repo has nothing to set up yet.
  if (!(await gh.branchSha(repo, await gh.defaultBranch(repo)))) return { kind: "empty" };
  const before = await gh.findIssueByTitle(repo, RECIPE_ISSUE_TITLE);
  if (before) return { kind: "filed-before", url: before.url };
  const issue = await gh.createIssue(repo, { title: RECIPE_ISSUE_TITLE, body: RECIPE_ISSUE_BODY, labels: [TRIGGER_LABEL] });
  return { kind: "filed", url: issue.url };
}
