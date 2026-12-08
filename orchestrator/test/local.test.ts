import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statusSchema } from "@factory/shared";
import { isBoilerplate, keptMcpServers, LocalExecutor } from "../src/executors/local";
import type { AgentEvent } from "../src/agents/events";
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
echo "$VIATOR_API_KEY|$GITHUB_TOKEN|$CLAUDE_CODE_OAUTH_TOKEN" > "$PWD/../secret.txt"
echo '{"type":"system","subtype":"init","session_id":"s-1","model":"m"}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__factory__report_stage","input":{"stage":"triage","summary":"Reading"}}]}}'
case "$*" in
  *--resume*) echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-1","total_cost_usd":0.3,"usage":{"input_tokens":1,"output_tokens":1},"modelUsage":{"m":{"inputTokens":3,"outputTokens":3}}}' ;;
  *) sleep 1; echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-1","total_cost_usd":0.1,"usage":{"input_tokens":1,"output_tokens":1}}' ;;
esac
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
  const resumed: AgentEvent[] = [];
  await until(async () => {
    resumed.push(...(await exec.events(job)));
    return resumed.some((e) => e.kind === "result");
  });
  expect(resumed.map((e) => e.kind)).toContain("report");
  // Claude reports the session's $0.30 so far; this run added $0.20 to the first run's $0.10.
  const usage = resumed.find((e) => e.kind === "usage") as Extract<AgentEvent, { kind: "usage" }>;
  expect(usage.sessionCostUsd).toBe(0.3);
  expect(usage.costUsd).toBeCloseTo(0.2, 9);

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

test("the PM's workspace: an empty folder for a repo with no commits, then a checkout once code lands", async () => {
  const origin = join(root, "empty.git");
  const clone = join(root, "empty");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, clone);
  const pm = new LocalExecutor({ checkouts: { "Lucaas27/new-app": clone }, root: join(root, "pm-state"), claudeBin: "true", mcpCommand: [], playbook: "", gitIdentity: { name: "t", email: "t@t" } });
  const repo = { owner: "Lucaas27", repo: "new-app" };
  const empty = await pm.ideaWorkspace(repo);
  expect(empty.newProject).toBe(true);

  const work = join(root, "empty-work");
  git(root, "clone", "-q", origin, work);
  writeFileSync(join(work, "README.md"), "# new-app\n");
  git(work, "add", ".");
  git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "chore: start");
  git(work, "push", "-q", "origin", "HEAD:main");
  const readme = await pm.ideaWorkspace(repo);
  expect(readme).toEqual({ dir: empty.dir, newProject: true });
  expect(existsSync(join(readme.dir, "README.md"))).toBe(true);

  writeFileSync(join(work, "index.ts"), "export {};\n");
  git(work, "add", ".");
  git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "feat: code");
  git(work, "push", "-q", "origin", "HEAD:main");
  expect((await pm.ideaWorkspace(repo)).newProject).toBe(false);
});

test("boilerplate files don't count as code", () => {
  for (const f of ["README.md", "LICENSE", ".gitignore", ".github/workflows/ci.yml", "docs/README.md"]) expect(isBoilerplate(f)).toBe(true);
  for (const f of ["index.ts", "package.json", "src/app.py"]) expect(isBoilerplate(f)).toBe(false);
});

test("the PM's workspace and a job's worktree take turns on the shared checkout", async () => {
  const repo = { owner: "Lucaas27", repo: "my-app" };
  const results = await Promise.all([exec.ideaWorkspace(repo), exec.ideaWorkspace(repo), exec.ideaWorkspace(repo)]);
  expect(results.every((r) => existsSync(r.dir))).toBe(true);
});

test("only the kept MCP servers are copied from the owner's Claude config", () => {
  const home = mkdtempSync(join(tmpdir(), "factory-claude-"));
  const repo = mkdtempSync(join(tmpdir(), "factory-repo-"));
  writeFileSync(
    join(home, ".claude.json"),
    JSON.stringify({
      mcpServers: { stitch: { type: "http", url: "https://stitch.example/mcp" }, slack: { command: "slack-mcp" } },
      projects: { [repo]: { mcpServers: { other: { command: "x" } } } },
    }),
  );
  expect(keptMcpServers(["stitch"], [repo], { CLAUDE_CONFIG_DIR: home })).toEqual({ stitch: { type: "http", url: "https://stitch.example/mcp" } });
  // A repo's own .mcp.json comes first, as it would for Claude Code.
  writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { stitch: { command: "local-stitch" } } }));
  expect(keptMcpServers(["stitch", "missing"], [repo], { CLAUDE_CONFIG_DIR: home })).toEqual({ stitch: { command: "local-stitch" } });
  expect(keptMcpServers([], [repo], { CLAUDE_CONFIG_DIR: home })).toEqual({});
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

test("a run in a managed checkout reads a fresh GitHub token through gh, never a frozen GH_TOKEN", async () => {
  const state = join(root, "managed-state");
  const clone = join(state, "checkouts", "Lucaas27", "managed");
  git(root, "clone", "-q", join(root, "origin.git"), clone);
  const bin = join(root, "fake-bin");
  execFileSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$GH_TOKEN"\n`, { mode: 0o755 });
  const fake = join(root, "fake-claude-gh.sh");
  writeFileSync(
    fake,
    `#!/bin/sh
out="$PWD/../gh.txt"
echo "env:$GH_TOKEN" > "$out"
gh >> "$out"
sleep 1.5
gh >> "$out"
echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-2","total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}'
`,
    { mode: 0o755 },
  );
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    let n = 0;
    const managed = new LocalExecutor({ checkouts: {}, root: state, claudeBin: fake, mcpCommand: ["bun", "server.ts"], playbook: "", githubToken: async () => `token-${++n}`, env: { GH_TOKEN: undefined } });
    const managedJob = { ...job, issue: { ...job.issue, repo: { owner: "Lucaas27", repo: "managed" }, number: 9 } };
    await managed.start(managedJob, "Work issue 9");
    await until(async () => (await managed.events(managedJob)).some((e) => e.kind === "result"));
    const [env, first, second] = readFileSync(join(state, "worktrees", "Lucaas27__managed", "gh.txt"), "utf8").trim().split("\n");
    expect(env).toBe("env:");
    expect(first).toMatch(/^token-\d+$/);
    expect(second).toMatch(/^token-\d+$/);
    expect(Number(second!.slice(6))).toBeGreaterThan(Number(first!.slice(6)));
  } finally {
    process.env.PATH = path;
  }
});

// A stand-in `codex`: `login status` succeeds unless the marker file exists, `exec` prints JSONL.
test("a codex job runs `codex exec`, resumes its thread, and charges only what each run added", async () => {
  const fake = join(root, "fake-codex.sh");
  writeFileSync(
    fake,
    `#!/bin/sh
if [ "$1" = login ]; then [ -f "${root}/logged-out" ] && exit 1; exit 0; fi
printf '%s\\n' "$@" > "$PWD/../codex-args-$$.txt"
echo "$CLAUDE_CODE_OAUTH_TOKEN|$GIT_AUTHOR_NAME" > "$PWD/../codex-env.txt"
echo '{"type":"thread.started","thread_id":"th-1"}'
echo '{"type":"item.completed","item":{"id":"i1","type":"mcp_tool_call","server":"factory","tool":"report_stage","status":"completed","arguments":{"stage":"triage","summary":"Reading"}}}'
case "$*" in
  *resume*) echo '{"type":"turn.completed","usage":{"input_tokens":3000000,"cached_input_tokens":0,"output_tokens":300000}}' ;;
  *) sleep 1; echo '{"type":"turn.completed","usage":{"input_tokens":1000000,"cached_input_tokens":0,"output_tokens":100000}}' ;;
esac
`,
  );
  chmodSync(fake, 0o755);
  const codex = new LocalExecutor({
    checkouts: { "Lucaas27/my-app": checkout },
    root: join(root, "codex-state"),
    codexBin: fake,
    mcpCommand: ["bun", "server.ts"],
    playbook: "PLAYBOOK",
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
  });
  const cjob: Job = { ...job, issue: { ...job.issue, number: 9 }, status: { ...job.status, harness: "codex", model: "gpt-6.2-sol" } };
  await codex.start(cjob, "Work issue 9");
  const worktree = join(root, "codex-state", "worktrees", "Lucaas27__my-app", "9-a1");
  const first: AgentEvent[] = [];
  await until(async () => {
    first.push(...(await codex.events(cjob)));
    return first.some((e) => e.kind === "result");
  });
  expect(first.map((e) => e.kind)).toEqual(["session", "report", "usage", "result"]);
  // No Claude credential reaches a Codex run.
  expect(readFileSync(join(worktree, "..", "codex-env.txt"), "utf8").trim()).toBe("|Lucaas27");
  const usage1 = first.find((e) => e.kind === "usage") as Extract<AgentEvent, { kind: "usage" }>;
  expect(usage1.costUsd).toBeCloseTo(1 * 2 + 0.1 * 10, 9);

  await until(async () => (await codex.state(cjob)) === "idle");
  await codex.resume(cjob, "The owner answered: CSV");
  const second: AgentEvent[] = [];
  await until(async () => {
    second.push(...(await codex.events(cjob)));
    return second.some((e) => e.kind === "result");
  });
  // The thread's totals went from 1M/100k to 3M/300k tokens: this run added 2M in and 200k out.
  const usage2 = second.find((e) => e.kind === "usage") as Extract<AgentEvent, { kind: "usage" }>;
  expect(usage2.inputTokens).toBe(2_000_000);
  expect(usage2.costUsd).toBeCloseTo(2 * 2 + 0.2 * 10, 9);
  const resumeArgs = readFileSync(join(worktree, "..", readdirSync(join(worktree, "..")).filter((f) => f.startsWith("codex-args-")).sort().at(-1)!), "utf8");
  expect(resumeArgs.split("\n").slice(0, 3)).toEqual(["exec", "resume", "th-1"]);
  await codex.cleanup(cjob);
});

test("a codex job without a login fails to start with the fix, not a crash", async () => {
  writeFileSync(join(root, "logged-out"), "");
  const codex = new LocalExecutor({ checkouts: { "Lucaas27/my-app": checkout }, root: join(root, "codex-state2"), codexBin: join(root, "fake-codex.sh"), mcpCommand: [], playbook: "" });
  const cjob: Job = { ...job, issue: { ...job.issue, number: 10 }, status: { ...job.status, harness: "codex" } };
  await expect(codex.start(cjob, "x")).rejects.toThrow("codex login");
  const missing = new LocalExecutor({ checkouts: { "Lucaas27/my-app": checkout }, root: join(root, "codex-state3"), codexBin: join(root, "no-such-codex"), mcpCommand: [], playbook: "" });
  await expect(missing.start({ ...cjob, issue: { ...cjob.issue, number: 11 } }, "x")).rejects.toThrow("isn't installed");
  rmSync(join(root, "logged-out"));
});

test("a repo's secrets reach only that repo's agent, by name in the prompt and by value in the env; reserved names are dropped", async () => {
  const asked: string[] = [];
  const withSecrets = new LocalExecutor({
    checkouts: { "Lucaas27/my-app": checkout },
    root: join(root, "state-secrets"),
    claudeBin: join(root, "fake-claude.sh"),
    mcpCommand: ["bun", "server.ts"],
    playbook: "PLAYBOOK",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
    repoSecrets: async (repo) => {
      asked.push(repo);
      return { VIATOR_API_KEY: "viator-secret-123", GITHUB_TOKEN: "evil", CLAUDE_CODE_OAUTH_TOKEN: "stolen" };
    },
  });
  const j = { ...job, issue: { ...job.issue, number: 9 } };
  await withSecrets.start(j, "Work issue 9");
  const worktree = join(root, "state-secrets", "worktrees", "Lucaas27__my-app", "9-a1");
  await until(async () => existsSync(join(worktree, "..", "secret.txt")));
  expect(asked).toEqual(["Lucaas27/my-app"]);
  // The secret arrives; a reserved name can't replace the factory's own token or GitHub's.
  const [viator, github, claude] = readFileSync(join(worktree, "..", "secret.txt"), "utf8").trim().split("|");
  expect([viator, github === "evil", claude]).toEqual(["viator-secret-123", false, "tok"]);
  const args = readdirSync(join(worktree, "..")).filter((f) => f.startsWith("args-")).map((f) => readFileSync(join(worktree, "..", f), "utf8")).join("\n");
  expect(args).toContain("`VIATOR_API_KEY`");
  expect(args).not.toContain("viator-secret-123");
  // Nothing persisted: the value is in no file of the run directory.
  const dir = join(root, "state-secrets");
  const found = spawnSync("grep", ["-r", "-l", "viator-secret-123", dir, "--exclude=secret.txt", "--exclude-dir=.git"]);
  expect(found.status).toBe(1); // grep found nothing
});

test("each finished segment's transcript is archived once, gzipped; a failed archive is tried again", async () => {
  const kept = new Map<string, string>();
  let fail = true;
  const archiving = new LocalExecutor({
    checkouts: { "Lucaas27/my-app": checkout },
    root: join(root, "state"),
    claudeBin: join(root, "fake-claude.sh"),
    mcpCommand: ["bun", "server.ts"],
    playbook: "PLAYBOOK",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
    archive: async (_job, name, gzipped) => {
      if (fail) return false;
      expect(kept.has(name)).toBe(false);
      kept.set(name, new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(gzipped))));
      return true;
    },
  });
  const j = { ...job, issue: { ...job.issue, number: 9 } };
  await archiving.start(j, "Work issue 9");
  await until(async () => (await archiving.events(j)).some((e) => e.kind === "result"));
  await until(async () => (await archiving.state(j)) === "idle");
  await archiving.events(j);
  await Bun.sleep(50);
  expect(kept.size).toBe(0); // refused: nothing marked done
  fail = false;
  await archiving.events(j);
  await Bun.sleep(50);
  expect(kept.size).toBe(0); // backs off after a refusal instead of retrying on every read
  (archiving as unknown as { archiveRetryAt: Map<string, number> }).archiveRetryAt.clear();
  await until(async () => (await archiving.events(j), await Bun.sleep(20), kept.has("segment-1.jsonl.gz")));
  expect(kept.get("segment-1.jsonl.gz")).toContain('"session_id":"s-1"');
  await archiving.events(j);
  await Bun.sleep(50);
  expect([...kept.keys()].filter((k) => k === "segment-1.jsonl.gz")).toHaveLength(1);
  await archiving.cleanup(j);
});
