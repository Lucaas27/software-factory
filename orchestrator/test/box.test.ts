import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { statusSchema } from "@factory/shared";
import { fileCodexAuth, sha } from "../src/executors/codex-auth";
import { BoxExecutor, type BoxApi, type BoxHandle } from "../src/executors/box";
import type { AgentEvent } from "../src/agents/events";
import { forgetSecrets, maskSecrets } from "../src/secrets";
import type { Job } from "../src/source/issues";

// The Box executor against a stand-in Box: /workspace/home is a temp directory, commands really
// run in a shell, and `claude` is a script that writes stream-json. Installing the CLIs and the
// clone are skipped (the setup script is recognised by its content); the real Box API isn't touched.

let root: string;
let bin: string;
const created: string[] = [];
const deleted: string[] = [];
const tokens: string[] = [];
let gone = false;

// Each Box has its own home directory, like a real one.
const homeOf = (id: string) => join(root, `home-${id}`);

function fakeBox(id: string): BoxHandle {
  const local = (s: string) => s.replaceAll("/workspace/home", homeOf(id));
  mkdirSync(join(homeOf(id), "repo"), { recursive: true });
  return {
    id,
    async exec(command) {
      if (command.includes("need claude") || command.includes("need codex")) return { exitCode: 0, stdout: "" };
      // The real command kills every claude in the Box; here it may only touch this test's own sleeper.
      const r = spawnSync("sh", ["-c", local(command).replaceAll("'[c]laude'", "'[s]leep 31.7'")], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
      return { exitCode: r.status ?? 1, stdout: `${r.stdout}${r.stderr}` };
    },
    async readText(path, offset, length) {
      const p = local(path);
      if (!existsSync(p)) return null;
      return readFileSync(p).subarray(offset, offset + length).toString("utf8");
    },
    async readBytes(path) {
      return new Uint8Array(readFileSync(local(path)));
    },
    async write(path, content) {
      const p = local(path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, local(content));
      if (path.endsWith("github-token")) tokens.push(content);
    },
    async delete() {
      deleted.push(id);
    },
  };
}
const api: BoxApi = {
  async create({ name }) {
    created.push(name);
    return fakeBox(`box-${created.length}`);
  },
  async get(id) {
    return gone ? null : fakeBox(id);
  },
  async list() {
    return [];
  },
  async remove(id) {
    deleted.push(id);
  },
};

let exec: BoxExecutor;
let job: Job;
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 80; i++) {
    if (await check()) return;
    await Bun.sleep(100);
  }
  throw new Error("timed out");
};
const drain = async (j: Job, done: (e: AgentEvent[]) => boolean) => {
  const all: AgentEvent[] = [];
  await until(async () => {
    all.push(...(await exec.events(j)));
    return done(all);
  });
  return all;
};
const withNumber = (n: number): Job => ({ ...job, issue: { ...job.issue, number: n } });
const argsFiles = (home: string) => readdirSync(home).filter((f) => f.startsWith("args-")).map((f) => readFileSync(join(home, f), "utf8"));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "factory-box-"));
  bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh
printf '%s\\n' "$@" > "$PWD/../args-$$.txt"
echo "$VIATOR_API_KEY|$CLAUDE_CODE_OAUTH_TOKEN|$GIT_AUTHOR_NAME" > "$PWD/../env.txt"
echo '{"type":"system","subtype":"init","session_id":"s-1","model":"m"}'
case "$*" in
  *--resume*) echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-1","total_cost_usd":0.3,"usage":{"input_tokens":1,"output_tokens":1}}' ;;
  *) sleep 1; echo '{"type":"result","subtype":"success","is_error":false,"session_id":"s-1","total_cost_usd":0.1,"usage":{"input_tokens":1,"output_tokens":1}}' ;;
esac
`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  exec = new BoxExecutor({
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
    api,
    stopGraceMs: 500,
    root: join(root, "state"),
    mcpSource: async () => "// mcp",
    playbook: "PLAYBOOK",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" },
    githubToken: async () => "ghs_install",
    repoSecrets: async () => ({ VIATOR_API_KEY: "viator-secret-123", CLAUDE_CODE_OAUTH_TOKEN: "stolen" }),
  });
  job = {
    issue: { repo: { owner: "Lucaas27", repo: "my-app" }, number: 3, title: "x", body: "", url: "", state: "open", labels: [], author: "a", assignees: [], updatedAt: "" },
    status: statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "claude-sonnet-5-5", executor: "box", orchestrator: "t", updatedAt: "" }),
    statusCommentId: 1,
  };
});
afterAll(() => {
  forgetSecrets();
  rmSync(root, { recursive: true, force: true });
});

test("creates one Box, runs claude in it with the repo's secrets, streams events and resumes the session", async () => {
  await exec.start(job, "Work issue 3");
  expect(created).toEqual(["factory-my-app-3-a1"]);
  expect(exec.boxId(job)).toBe("box-1");
  const home = homeOf("box-1");
  expect(tokens.at(-1)).toBe("ghs_install");
  expect(await exec.state(job)).toBe("running");
  const first = await drain(job, (e) => e.some((x) => x.kind === "result"));
  expect(first.find((e) => e.kind === "session")).toMatchObject({ sessionId: "s-1" });
  await until(async () => (await exec.state(job)) === "idle");
  // Secrets arrive by value, minus reserved names; the prompt names them; the token is the orchestrator's.
  expect(readFileSync(join(home, "env.txt"), "utf8").trim()).toBe("viator-secret-123|tok|Lucaas27");
  const prompt = readFileSync(join(home, ".factory", "prompt-1.txt"), "utf8");
  expect(prompt).toContain("Work issue 3");
  expect(prompt).toContain("`VIATOR_API_KEY`");
  expect(prompt).not.toContain("viator-secret-123");
  expect(maskSecrets("x viator-secret-123 y")).not.toContain("viator-secret-123");
  expect(argsFiles(home).join("\n")).toContain("claude-sonnet-5-5");

  await exec.resume(job, "The owner answered: CSV");
  const second = await drain(job, (e) => e.some((x) => x.kind === "result"));
  expect(second.filter((e) => e.kind === "result")).toHaveLength(1);
  expect(argsFiles(home).find((a) => a.includes("--resume"))!.split("\n")).toContain("s-1");
});

test("a run that dies without a result is reported once as a crash", async () => {
  const j = withNumber(4);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho oops >&2\nexit 3\n");
  await exec.start(j, "crash");
  const events = await drain(j, (e) => e.some((x) => x.kind === "result"));
  expect(events.find((e) => e.kind === "result")).toMatchObject({ ok: false });
  expect(String((events.find((e) => e.kind === "result") as { error?: string }).error)).toContain("oops");
  expect((await exec.events(j)).filter((e) => e.kind === "result")).toHaveLength(0);
});

test("stop interrupts a running agent; cleanup deletes the Box; a missing Box is gone", async () => {
  const j = withNumber(5);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexec sleep 31.7\n");
  await exec.start(j, "long");
  expect(await exec.state(j)).toBe("running");
  expect(await exec.stop(j)).toBe("confirmed");
  expect(await exec.state(j)).toBe("idle");
  await exec.cleanup(j);
  expect(deleted).toEqual(["box-3"]);
  expect(exec.boxId(j)).toBeNull();
  gone = true;
  expect(await exec.state(job)).toBe("gone");
  gone = false;
});

const authJson = (refresh: string, token: string) => JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "a", refresh_token: token }, last_refresh: refresh });

test("a Codex job in a Box signs in with a copy of the login, runs codex with the same arguments and takes the refreshed login back", async () => {
  const codexHome = join(root, "codex-home");
  const store = fileCodexAuth(codexHome);
  const original = authJson("2026-12-08T10:00:00Z", "rt-1");
  store.write(original);
  // A Codex whose run rotates the refresh token, as the real one does.
  writeFileSync(
    join(bin, "codex"),
    `#!/bin/sh
printf '%s\n' "$@" > "$PWD/../codex-args.txt"
echo "$CODEX_HOME|$VIATOR_API_KEY" > "$PWD/../codex-env.txt"
cp "$CODEX_HOME/auth.json" "$PWD/../codex-auth-seen.txt"
printf '%s' '{"auth_mode":"chatgpt","tokens":{"access_token":"b","refresh_token":"rt-2"},"last_refresh":"2026-12-08T11:00:00Z"}' > "$CODEX_HOME/auth.json"
echo '{"type":"thread.started","thread_id":"th-1"}'
echo '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":0,"output_tokens":5}}'
`,
  );
  chmodSync(join(bin, "codex"), 0o755);
  const codexExec = new BoxExecutor({
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
    api,
    stopGraceMs: 500,
    root: join(root, "state-codex"),
    mcpSource: async () => "// mcp",
    playbook: "PLAYBOOK",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "claude-tok" },
    codexAuth: store,
    githubToken: async () => "ghs_install",
    repoSecrets: async () => ({ VIATOR_API_KEY: "viator-secret-123" }),
  });
  const j = { ...withNumber(6), status: { ...job.status, harness: "codex" as const, model: "gpt-6.2-sol" } };
  await codexExec.start(j, "Work issue 6");
  const all: AgentEvent[] = [];
  await until(async () => {
    all.push(...(await codexExec.events(j)));
    return all.some((e) => e.kind === "result");
  });
  const home = homeOf(codexExec.boxId(j)!);
  expect(all.find((e) => e.kind === "session")).toMatchObject({ sessionId: "th-1" });
  expect(all.find((e) => e.kind === "result")).toMatchObject({ ok: true });
  // The Box got the login, a CODEX_HOME of its own, the repo's secrets, and no Claude token.
  expect(readFileSync(join(home, "codex-auth-seen.txt"), "utf8")).toBe(original);
  expect(readFileSync(join(home, "codex-env.txt"), "utf8").trim()).toBe(`${home}/.factory/codex|viator-secret-123`);
  expect(readFileSync(join(home, ".factory", "env"), "utf8")).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
  const args = readFileSync(join(home, "codex-args.txt"), "utf8");
  expect(args.split("\n")).toContain("gpt-6.2-sol");
  expect(args).toContain("--dangerously-bypass-approvals-and-sandbox");
  expect(args.some((a: string) => a.includes("attribution"))).toBe(false);
  expect(args).toContain("<factory-playbook>");
  expect(args).toContain("Work issue 6");
  // Once the run has ended its refreshed login is this machine's, and the Box no longer holds one.
  await until(async () => (await codexExec.events(j), store.read() !== original));
  expect(store.read()).toContain("rt-2");
  expect(existsSync(join(home, ".factory", "codex", "auth.json"))).toBe(false);
  expect(readFileSync(join(codexHome, "auth.json")).length).toBe(store.read()!.length);
  expect(statSync(join(codexHome, "auth.json")).mode & 0o777).toBe(0o600);
});

test("a login that changed on this machine during the run is not overwritten by the Box's copy", async () => {
  const codexHome = join(root, "codex-home-2");
  const store = fileCodexAuth(codexHome);
  store.write(authJson("2026-12-08T10:00:00Z", "rt-1"));
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nprintf '%s' '${authJson("2026-12-08T11:00:00Z", "rt-box")}' > "$CODEX_HOME/auth.json"\nsleep 1\necho '{"type":"turn.completed","usage":{}}'\n`);
  const codexExec = new BoxExecutor({ gitIdentity: { name: "Lucaas27", email: "l@example.com" }, api, root: join(root, "state-codex-2"), mcpSource: async () => "// mcp", playbook: "P", env: {}, codexAuth: store, githubToken: async () => "t" });
  const j = { ...withNumber(7), status: { ...job.status, harness: "codex" as const, model: "gpt-6.2-sol" } };
  await codexExec.start(j, "x");
  // Someone ran `codex login` again here meanwhile.
  const relogin = authJson("2026-12-08T10:30:00Z", "rt-relogin");
  store.write(relogin);
  await until(async () => ((await codexExec.events(j)), (await codexExec.state(j)) === "idle"));
  await codexExec.events(j);
  expect(store.read()).toBe(relogin);
  expect(sha(store.read()!)).toBe(sha(relogin));
});

test("a Codex job with no login here is refused before a Box is created", async () => {
  const before = created.length;
  const noLogin = new BoxExecutor({ gitIdentity: { name: "Lucaas27", email: "l@example.com" }, api, root: join(root, "state-codex-3"), mcpSource: async () => "", playbook: "P", env: {}, codexAuth: fileCodexAuth(join(root, "nowhere")), githubToken: async () => "t" });
  const j = { ...withNumber(8), status: { ...job.status, harness: "codex" as const } };
  await expect(noLogin.start(j, "x")).rejects.toThrow("Codex isn't logged in");
  expect(created.length).toBe(before);
});

test("a job that fails to start deletes the Box it just created", async () => {
  const j = withNumber(30);
  const bad = new BoxExecutor({ gitIdentity: { name: "Lucaas27", email: "l@example.com" }, api, root: join(root, "state"), mcpSource: async () => { throw new Error("bundle failed"); }, playbook: "P", env: { CLAUDE_CODE_OAUTH_TOKEN: "tok" }, githubToken: async () => "t" });
  const before = deleted.length;
  await expect(bad.start(j, "x")).rejects.toThrow("bundle failed");
  expect(deleted.length).toBe(before + 1);
  expect(bad.boxId(j)).toBeNull();
});

test("a long repo name is cut short in the Box name, never the issue number or attempt", async () => {
  const j = withNumber(31);
  j.issue.repo.repo = "r".repeat(70);
  await exec.start(j, "x");
  expect(created.at(-1)).toBe(`factory-${"r".repeat(40)}-31-a1`);
  await exec.cleanup(j);
});

test("the repo's setup runs in the clone before the agent, and its path comes first for the agent", async () => {
  const j = withNumber(40);
  const repoDir = join(homeOf(`box-${created.length + 1}`), "repo");
  mkdirSync(join(repoDir, ".factory"), { recursive: true });
  writeFileSync(join(repoDir, ".factory", "setup.json"), JSON.stringify({ setup: ["echo installed > ../setup-ran.txt"], path: ["$HOME/.cache/tool/bin"], checks: ["true"] }));
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$PATH" > "$PWD/../path.txt"\necho '{"type":"result","subtype":"success","is_error":false,"session_id":"s-9","total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}'\n`);
  await exec.start(j, "x");
  const home = homeOf(exec.boxId(j)!);
  expect(readFileSync(join(home, "setup-ran.txt"), "utf8").trim()).toBe("installed");
  await until(async () => existsSync(join(home, "path.txt")));
  const path = readFileSync(join(home, "path.txt"), "utf8").trim().split(":");
  expect(path[0]).toBe(join(home, ".factory", "bin"));
  expect(path[1]).toBe(`${process.env.HOME}/.cache/tool/bin`);
  await exec.cleanup(j);
});

test("a failing setup fails the start with its output and deletes the Box", async () => {
  const j = withNumber(41);
  const repoDir = join(homeOf(`box-${created.length + 1}`), "repo");
  mkdirSync(join(repoDir, ".factory"), { recursive: true });
  writeFileSync(join(repoDir, ".factory", "setup.json"), JSON.stringify({ setup: ["echo no flutter for you", "exit 7"] }));
  const before = deleted.length;
  await expect(exec.start(j, "x")).rejects.toThrow(/setup .* failed \(7\):\nno flutter for you/);
  expect(deleted.length).toBe(before + 1);
});
