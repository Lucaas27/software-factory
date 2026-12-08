import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { statusSchema } from "@factory/shared";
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
      if (command.includes("need claude")) return { exitCode: 0, stdout: "" };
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
    api,
    stopGraceMs: 500,
    root: join(root, "state"),
    mcpSource: async () => "// mcp",
    playbook: "PLAYBOOK",
    gitIdentity: { name: "Lucaas27", email: "l@example.com" },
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

test("a Codex job is refused with a clear reason", async () => {
  const j = { ...withNumber(6), status: { ...job.status, harness: "codex" as const } };
  await expect(exec.start(j, "x")).rejects.toThrow("Codex jobs can't run in an Upstash Box");
});
