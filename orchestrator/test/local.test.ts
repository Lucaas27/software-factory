import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statusSchema } from "@factory/shared";
import { LocalExecutor } from "../src/executors/local";
import type { Job } from "../src/source/issues";

// Runs the local executor against a real git checkout and a stand-in `claude` that writes
// stream-json and records its arguments and environment.

let root: string;
let checkout: string;
let exec: LocalExecutor;
let job: Job;

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "factory-local-"));
  const origin = join(root, "origin.git");
  checkout = join(root, "checkout");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, checkout);
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "chore: init");
  git(checkout, "push", "-q", "origin", "main");
  const fake = join(root, "fake-claude.sh");
  writeFileSync(
    fake,
    `#!/bin/sh
printf '%s\\n' "$@" > "$PWD/../args-$$.txt"
echo "$GIT_AUTHOR_NAME|$CLAUDE_CODE_OAUTH_TOKEN" > "$PWD/../env.txt"
echo '{"type":"system","subtype":"init","session_id":"s-1","model":"m"}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__factory__report_stage","input":{"stage":"triage","summary":"Reading"}}]}}'
case "$*" in *--resume*) sleep 0 ;; *) sleep 1 ;; esac
echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-1","total_cost_usd":0.1,"usage":{"input_tokens":1,"output_tokens":1}}'
`,
  );
  chmodSync(fake, 0o755);
  exec = new LocalExecutor({
    checkouts: { "Lucaas27/my-app": checkout },
    root: join(root, "state"),
    claudeBin: fake,
    mcpCommand: ["bun", "server.ts"],
    playbook: "PLAYBOOK",
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
  });
  job = {
    issue: { repo: { owner: "Lucaas27", repo: "my-app" }, number: 3, title: "x", body: "", url: "", state: "open", labels: [], author: "a", assignees: [], updatedAt: "" },
    status: statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "claude-opus-5-5", executor: "local", orchestrator: "t", updatedAt: "" }),
    statusCommentId: 1,
  };
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await Bun.sleep(100);
  }
  throw new Error("timed out");
};

test("starts in a worktree of origin/main, streams events, and resumes the session", async () => {
  await exec.start(job, "Work issue 3");
  const worktree = join(root, "state", "worktrees", "Lucaas27__my-app", "3-a1");
  expect(existsSync(join(worktree, ".git"))).toBe(true);
  expect(await exec.state(job)).toBe("running");

  const seen: string[] = [];
  await until(async () => {
    seen.push(...(await exec.events(job)).map((e) => e.kind));
    return seen.includes("result");
  });
  expect(seen).toEqual(["session", "report", "activity", "usage", "result"]);
  expect(readFileSync(join(worktree, "..", "env.txt"), "utf8").trim()).toBe("Lucaas27|tok");
  expect(await exec.events(job)).toEqual([]); // nothing twice

  await until(async () => (await exec.state(job)) === "idle");
  await exec.resume(job, "The owner answered: CSV");
  const resumed: string[] = [];
  await until(async () => {
    resumed.push(...(await exec.events(job)).map((e) => e.kind));
    return resumed.includes("result");
  });
  expect(resumed).toContain("report");

  await exec.cleanup(job);
  expect(existsSync(worktree)).toBe(false);
});

test("a message sent while the agent runs is delivered when its turn ends", async () => {
  const second = { ...job, issue: { ...job.issue, number: 4 } };
  await exec.start(second, "Work issue 4");
  await exec.resume(second, "Also handle XLSX");
  const seen: string[] = [];
  await until(async () => {
    seen.push(...(await exec.events(second)).map((e) => e.kind));
    return seen.filter((k) => k === "result").length >= 2;
  });
  expect(seen.filter((k) => k === "session")).toHaveLength(2);
});
