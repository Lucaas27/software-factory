import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statusSchema } from "@factory/shared";
import { LocalExecutor } from "../src/executors/local";
import type { Job } from "../src/source/issues";

// A job's worktree must be cut from the repo's current default branch on origin, never from a
// commit left over from an earlier run or a default branch that has since changed.

let root: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();

const job = (number: number): Job => ({
  issue: { repo: { owner: "Lucaas27", repo: "wt-app" }, number, title: "x", body: "", url: "", state: "open", labels: [], author: "a", assignees: [], updatedAt: "" },
  status: statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "claude-opus-5-5", executor: "local", orchestrator: "t", updatedAt: "" }),
  statusCommentId: 1,
});

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "factory-wt-"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

// A stand-in `claude` that exits at once: start() only needs the worktree and setup.
function executor(name: string, checkout: string) {
  const fake = join(root, `${name}-claude.sh`);
  writeFileSync(fake, `#!/bin/sh\necho '{"type":"result","subtype":"success","is_error":false,"session_id":"s","total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}'\n`);
  chmodSync(fake, 0o755);
  return new LocalExecutor({
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
    checkouts: { "Lucaas27/wt-app": checkout },
    root: join(root, name, "state"),
    claudeBin: fake,
    mcpCommand: ["bun", "server.ts"],
    playbook: "PLAYBOOK",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
  });
}

function repo(name: string) {
  const origin = join(root, name, "origin.git");
  const checkout = join(root, name, "checkout");
  mkdirSync(join(root, name), { recursive: true });
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, checkout);
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "chore: init");
  git(checkout, "push", "-q", "origin", "main");
  return { origin, checkout };
}

const headOf = (dir: string) => git(dir, "rev-parse", "HEAD");

test("a job cuts its worktree from the default branch as it is now, even when it changed", async () => {
  const { origin, checkout } = repo("renamed");
  // The checkout learns origin's default (main) at clone time, as a real clone does.
  git(checkout, "remote", "set-head", "origin", "main");
  // Then the default branch moves to `trunk` on origin.
  git(checkout, "checkout", "-q", "-b", "trunk");
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "feat: trunk work");
  git(checkout, "push", "-q", "origin", "trunk");
  git(origin, "symbolic-ref", "HEAD", "refs/heads/trunk");
  const trunk = headOf(checkout);

  const exec = executor("renamed", checkout);
  await exec.start(job(1), "Work issue 1");
  const worktree = join(root, "renamed", "state", "worktrees", "Lucaas27__wt-app", "1-a1");
  expect(headOf(worktree)).toBe(trunk);
  await exec.cleanup(job(1));
});

test("a worktree left by a start that never launched is replaced by one cut from the latest origin", async () => {
  const { checkout } = repo("stale");
  const exec = executor("stale", checkout);
  const worktree = join(root, "stale", "state", "worktrees", "Lucaas27__wt-app", "2-a1");
  // A leftover from an earlier start: it sits on the commit origin had then.
  git(checkout, "worktree", "add", "--detach", worktree, "main");
  const old = headOf(worktree);
  // origin/main moves on.
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "fix: newer");
  git(checkout, "push", "-q", "origin", "main");
  const latest = headOf(checkout);
  expect(latest).not.toBe(old);

  await exec.start(job(2), "Work issue 2");
  expect(existsSync(join(worktree, ".git"))).toBe(true);
  expect(headOf(worktree)).toBe(latest);
  await exec.cleanup(job(2));
});
