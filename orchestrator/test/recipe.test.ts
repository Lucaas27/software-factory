import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statusSchema } from "@factory/shared";
import { LocalExecutor } from "../src/executors/local";
import { parseRecipe, recipePath, setupScript } from "../src/recipe";
import type { Job } from "../src/source/issues";

test("a recipe parses with defaults, and a malformed one says what's wrong", () => {
  expect(parseRecipe(null)).toBeNull();
  expect(parseRecipe('{"checks":["bun test"]}')).toEqual({ setup: [], path: [], checks: ["bun test"] });
  expect(() => parseRecipe("{nope")).toThrow(".factory/setup.json isn't valid JSON");
  expect(() => parseRecipe('{"setup":"one string"}')).toThrow("setup:");
});

test("path entries resolve a leading ~ or $HOME, and the setup script stops at the first failure", () => {
  const recipe = parseRecipe('{"setup":["a","b"],"path":["~/x/bin","$HOME/y","${HOME}","/opt/z","~other/no"]}')!;
  expect(recipePath(recipe, "/h")).toEqual(["/h/x/bin", "/h/y", "/h", "/opt/z", "~other/no"]);
  expect(setupScript(recipe, ["/h/x/bin"])).toBe('set -e\nexport PATH="/h/x/bin:$PATH"\na\nb\n');
});

let root: string;
let checkout: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
const job = (n: number): Job => ({
  issue: { repo: { owner: "Lucaas27", repo: "app" }, number: n, title: "x", body: "", url: "", state: "open", labels: [], author: "a", assignees: [], updatedAt: "" },
  status: statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "claude-opus-5-5", executor: "local", orchestrator: "t", updatedAt: "" }),
  statusCommentId: 1,
});
const executor = () =>
  new LocalExecutor({ gitIdentity: { name: "Lucaas27", email: "l@example.com" }, checkouts: { "Lucaas27/app": checkout }, root: join(root, "state"), claudeBin: join(root, "claude.sh"), mcpCommand: ["bun", "s.ts"], playbook: "P", env: { CLAUDE_CODE_OAUTH_TOKEN: "tok", HOME: join(root, "home") } });
const commitRecipe = (recipe: unknown) => {
  mkdirSync(join(checkout, ".factory"), { recursive: true });
  writeFileSync(join(checkout, ".factory", "setup.json"), JSON.stringify(recipe));
  git(checkout, "add", ".");
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "recipe");
  git(checkout, "push", "-q", "origin", "main");
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "factory-recipe-"));
  const origin = join(root, "origin.git");
  checkout = join(root, "checkout");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, checkout);
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  git(checkout, "push", "-q", "origin", "main");
  writeFileSync(join(root, "claude.sh"), `#!/bin/sh\necho "$PATH" > "$PWD/../path.txt"\necho '{"type":"result","subtype":"success","is_error":false,"session_id":"s","total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}'\n`);
  chmodSync(join(root, "claude.sh"), 0o755);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a local job runs the repo's setup in its worktree first, with the recipe's path ahead for setup and agent", async () => {
  // The setup installs a tool into the cache dir and uses it straight away through the recipe's path.
  commitRecipe({ setup: ["mkdir -p ~/.cache/tool/bin", "printf '#!/bin/sh\\necho tool-ok\\n' > ~/.cache/tool/bin/mytool", "chmod +x ~/.cache/tool/bin/mytool", "mytool > setup-out.txt"], path: ["~/.cache/tool/bin"] });
  const exec = executor();
  await exec.start(job(1), "go");
  const worktree = join(root, "state", "worktrees", "Lucaas27__app", "1-a1");
  expect(readFileSync(join(worktree, "setup-out.txt"), "utf8").trim()).toBe("tool-ok");
  for (let i = 0; i < 50 && !existsSync(join(worktree, "..", "path.txt")); i++) await Bun.sleep(100);
  expect(readFileSync(join(worktree, "..", "path.txt"), "utf8").split(":")[0]).toBe(join(root, "home", ".cache", "tool", "bin"));
});

test("a failing local setup fails the start with its output, and the agent never runs", async () => {
  commitRecipe({ setup: ["echo missing toolchain >&2", "exit 4"] });
  const exec = executor();
  await expect(exec.start(job(2), "go")).rejects.toThrow(/failed \(4\):\nmissing toolchain/);
  expect(await exec.state(job(2))).not.toBe("running");
});
