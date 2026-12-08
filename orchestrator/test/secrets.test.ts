import { afterEach, beforeEach, expect, test } from "bun:test";
import { masker, parseEnvExample, secretNameProblem, stageOf } from "@factory/shared";
import { redact } from "../src/agents/claude";
import { configSchema } from "../src/config";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { Orchestrator } from "../src/loop";
import { reportSchema } from "../src/mcp/report";
import { forgetSecrets, leaksSecret, maskSecrets, rememberSecrets } from "../src/secrets";
import { parseStatus } from "@factory/shared";

const app = { owner: "Lucaas27", repo: "my-app" };
const KEY = "Lucaas27/my-app#1";
const report = (input: Record<string, unknown>) => ({ kind: "report" as const, report: input as never, raw: input });

let gh: FakeGitHub;
let exec: NullExecutor;
let orch: Orchestrator;
const labels = async () => (await gh.issue(app, 1)).labels;
const status = async () => parseStatus((await gh.comments(app, 1)).find((c) => c.body.includes("software-factory:status"))!.body)!;

beforeEach(async () => {
  gh = new FakeGitHub([app, { owner: "Lucaas27", repo: "software-factory" }]);
  await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({ models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
  exec = new NullExecutor();
  orch = new Orchestrator(gh, configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory" }), { local: exec, box: exec }, "mac");
  gh.file(app, { title: "Viator search", labels: ["factory"] });
  await orch.tick();
});
afterEach(forgetSecrets);

test("secret names: valid shapes only, and nothing that steers the machine or the agent tools", () => {
  expect(secretNameProblem("VIATOR_API_KEY")).toBeNull();
  expect(secretNameProblem("viator")).toContain("valid");
  expect(secretNameProblem("1KEY")).toContain("valid");
  for (const name of ["PATH", "NODE_OPTIONS", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "GIT_ASKPASS", "FACTORY_MACHINE_KEY", "LD_PRELOAD", "CODEX_HOME"]) {
    expect(secretNameProblem(name)).toContain("reserved");
  }
});

test(".env.example names, including commented-out and export lines", () => {
  const text = "# Viator\nVIATOR_API_KEY=\nexport MAPS_KEY=abc\n# OPTIONAL_TOKEN=\nlower=1\nPATH=/x\nnot a var\n";
  expect(parseEnvExample(text)).toEqual(["VIATOR_API_KEY", "MAPS_KEY", "OPTIONAL_TOKEN"]);
});

test("masking hides a value in plain, URL-encoded and JSON-escaped forms, and leaves short values alone", () => {
  const m = masker(["abc/def+ghi\"jkl", "no"]);
  expect(m.mask("key=abc/def+ghi\"jkl")).toBe("key=[redacted]");
  expect(m.mask(`url?k=${encodeURIComponent("abc/def+ghi\"jkl")}`)).toBe("url?k=[redacted]");
  expect(m.mask(JSON.stringify({ k: "abc/def+ghi\"jkl" }))).toBe('{"k":"[redacted]"}');
  expect(m.mask("no way")).toBe("no way");
  expect(m.leaks("x abc/def+ghi\"jkl y")).toBe(true);
});

test("the live view's redaction covers remembered secret values", () => {
  expect(redact("curl -H 'x-api-key: viator-secret-123'")).toContain("viator-secret-123");
  rememberSecrets(["viator-secret-123"]);
  expect(redact("curl -H 'x-api-key: viator-secret-123'")).toBe("curl -H 'x-api-key: [redacted]'");
  expect(leaksSecret("a viator-secret-123 b")).toBe(true);
  expect(maskSecrets("nothing here")).toBe("nothing here");
});

test("needsSecrets: valid names only, and only with waiting", () => {
  const ok = reportSchema.safeParse({ stage: "waiting", summary: "x", question: "Key?", needsSecrets: ["VIATOR_API_KEY"] });
  expect(ok.success).toBe(true);
  expect(reportSchema.safeParse({ stage: "waiting", summary: "x", question: "Key?", needsSecrets: ["PATH"] }).success).toBe(false);
  expect(reportSchema.safeParse({ stage: "implementing", summary: "x", needsSecrets: ["VIATOR_API_KEY"] }).success).toBe(false);
});

test("a missing secret goes to the issue by name, the job waits, and the owner's reply resumes it and clears the ask", async () => {
  exec.emit(KEY, report({ stage: "waiting", summary: "Needs a key", question: "I need the Viator API key to call the live API.", needsSecrets: ["VIATOR_API_KEY"] }), { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  expect(stageOf(await labels())).toBe("waiting");
  expect((await status()).needsSecrets).toEqual(["VIATOR_API_KEY"]);
  const asked = (await gh.comments(app, 1)).find((c) => c.body.includes("Viator API key") && !c.body.includes("software-factory:status"))!;
  expect(asked.body).toContain("`VIATOR_API_KEY`");
  expect(asked.body).toContain("in the panel");

  // What the panel posts once the owner has added the secret there.
  gh.say(app, 1, "Lucaas27", "Added `VIATOR_API_KEY` in the panel. Continue.");
  await orch.tick();
  expect(exec.resumed).toHaveLength(1);
  expect(exec.resumed[0]!.message).toContain("Added `VIATOR_API_KEY`");
  expect((await status()).needsSecrets).toEqual([]);
});

test("a value the agent echoes in its summary or question never reaches the issue or the status", async () => {
  rememberSecrets(["viator-secret-123"]);
  exec.emit(KEY, report({ stage: "waiting", summary: "Key viator-secret-123 gives 401", question: "Is viator-secret-123 right?" }), { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  const everything = JSON.stringify([...(await gh.comments(app, 1))]);
  expect(everything).not.toContain("viator-secret-123");
  expect(everything).toContain("[redacted]");
});

test("a PR carrying a secret value in its text or a commit message is sent back", async () => {
  rememberSecrets(["viator-secret-123"]);
  const pr = report({ stage: "pr", summary: "Done", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "x" } });
  gh.openPull(app, { number: 7, title: "feat: viator search", body: "Closes #1\n\nTested with viator-secret-123", branch: "feat/1-viator-search", headSha: "abc", commitMessages: ["feat(search): add\n\nRefs #1"] });
  exec.emit(KEY, pr);
  await orch.pump();
  expect(stageOf(await labels())).toBe("implementing");
  expect(exec.resumed[0]!.message).toContain("value of a repo secret");
  expect(exec.resumed[0]!.message).not.toContain("viator-secret-123");

  gh.openPull(app, { number: 7, title: "feat: viator search", body: "Closes #1", branch: "feat/1-viator-search", headSha: "def", commitMessages: ["feat(search): add\n\nRefs #1\n\nkey viator-secret-123"] });
  exec.emit(KEY, pr);
  await orch.pump();
  expect(exec.resumed[1]!.message).toContain("commit message contains the value");
});

test("free text that looks like a key is caught; ordinary answers, SHAs, paths and URLs are not", async () => {
  const { looksLikeSecret } = await import("@factory/shared");
  for (const bad of ["here: sk-abc123def456ghi789", "key ghp_abcdefghijklmnopqrstuv", "VIATOR=a1b2c3d4e5f6g7h8i9j0k1l2m3", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4"]) expect(looksLikeSecret(bad)).toBe(true);
  for (const ok of ["Use CSV, and keep the existing export button", "see 3469dc57566aa939400c0130be51644e3e160806", "edit src/components/export-button-v2-final.tsx please", "https://github.com/Lucaas27/software-factory/pull/55", "I added the key in Repositories"]) expect(looksLikeSecret(ok)).toBe(false);
});
