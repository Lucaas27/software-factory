import { beforeEach, expect, test } from "bun:test";
import { parseStatus, stageOf } from "@factory/shared";
import { configSchema } from "../src/config";
import { NullExecutor } from "../src/executor";
import { Control } from "../src/control";
import { FakeGitHub } from "../src/github/fake";
import { Orchestrator } from "../src/loop";

const app = { owner: "Lucaas27", repo: "my-app" };
const config = configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory" });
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
  orch = new Orchestrator(gh, config, { local: exec, box: exec }, "mac");
  gh.file(app, { title: "Export CSV", labels: ["factory"] });
  await orch.tick();
});

test("stage reports move the label and record session and spend", async () => {
  exec.emit(KEY, { kind: "session", sessionId: "s1", model: null }, report({ stage: "triage", summary: "Reading" }), report({ stage: "implementing", summary: "Adding export" }));
  expect(await orch.pump()).toEqual([`${KEY}:triage`, `${KEY}:implementing`]);
  expect(stageOf(await labels())).toBe("implementing");
  exec.emit(KEY, { kind: "usage", inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, costUsd: 0.5 }, { kind: "result", ok: false, sessionId: "s1", error: "boom" });
  await orch.pump();
  const s = await status();
  expect(s.sessionId).toBe("s1");
  expect(s.spend["1"]!.costUsd).toBe(0.5);
  expect(Object.values(s.spendDays)).toEqual([0.5]);
  expect(stageOf(await labels())).toBe("failed");
  expect(await labels()).not.toContain("factory");
});

test("a question goes to the issue and waits", async () => {
  exec.emit(KEY, report({ stage: "waiting", summary: "Unclear", question: "CSV or XLSX?" }), { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  expect(stageOf(await labels())).toBe("waiting");
  const asked = (await gh.comments(app, 1)).find((c) => c.body.includes("CSV or XLSX?") && !c.body.includes("software-factory:status"))!;
  expect(asked.body).toContain("@Lucaas27");
  expect(exec.resumed).toEqual([]);
});

test("a structured ask is posted as readable text and kept for the panel", async () => {
  const ask = { summary: "Which rule picks the destination?", options: [{ label: "Nearest centre", consequence: "Ships now." }, { label: "Wait for boundaries", consequence: "Blocked." }], recommended: 1, reason: "Cheap to change.", fallback: "use the nearest centre" };
  exec.emit(KEY, report({ stage: "waiting", summary: "Unclear", ask }), { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  expect(stageOf(await labels())).toBe("waiting");
  const asked = (await gh.comments(app, 1)).find((c) => c.body.includes("Which rule picks the destination?") && !c.body.includes("software-factory:status"))!;
  expect(asked.body).toContain("1. **Nearest centre** (recommended)");
  expect((await status()).ask?.recommended).toBe(1);
});

test("a run that ends without a final report is nudged once, then failed", async () => {
  exec.emit(KEY, report({ stage: "implementing", summary: "x" }), { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  expect(exec.resumed).toHaveLength(1);
  expect(stageOf(await labels())).toBe("implementing");
  exec.emit(KEY, { kind: "result", ok: true, sessionId: "s1", error: null });
  await orch.pump();
  expect(stageOf(await labels())).toBe("failed");
});

test("a PR with bad names or AI attribution is sent back; a clean one is accepted", async () => {
  gh.openPull(app, { number: 7, title: "Add export", body: "Adds it\n\nGenerated with [Claude Code](https://claude.com/claude-code)", branch: "factory/1", headSha: "abc", commitMessages: ["wip"] });
  const pr = { stage: "pr", summary: "Done", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "CSV export", assumptions: [], screenshots: [] } };
  exec.emit(KEY, report(pr));
  await orch.pump();
  expect(stageOf(await labels())).toBe("implementing");
  const sentBack = exec.resumed[0]!.message;
  expect(sentBack).toContain("not <type>/<issue>-<slug>");
  expect(sentBack).toContain("AI attribution");
  expect(sentBack).toContain("Closes #1");

  gh.openPull(app, { number: 7, title: "feat: add csv export", body: "Closes #1", branch: "feat/1-export-csv", headSha: "def", commitMessages: ["feat(export): add csv\n\nRefs #1"] });
  exec.emit(KEY, report(pr));
  await orch.pump();
  expect(stageOf(await labels())).toBe("pr");
  const s = await status();
  expect(s.pr).toBe(7);
  expect(s.branch).toBe("feat/1-export-csv");
  expect(s.assessment?.recommendation).toBe("merge");
});

test("a stage with its own model continues the session on that model, once, without a nudge", async () => {
  await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({
    models: { claude: "claude-haiku-5-5" },
    stageModels: { implementing: "claude-opus-5-5" },
    repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } },
  });
  gh.file(app, { title: "Second", labels: ["factory"] });
  await orch.tick();
  const key = "Lucaas27/my-app#2";
  const second = async () => parseStatus((await gh.comments(app, 2)).find((c) => c.body.includes("software-factory:status"))!.body)!;
  expect((await second()).stageModels).toEqual({ implementing: "claude-opus-5-5" });
  exec.emit(key, { kind: "session", sessionId: "s2", model: "claude-haiku-5-5" }, report({ stage: "implementing", summary: "x" }), { kind: "result", ok: true, sessionId: "s2", error: null });
  await orch.pump();
  expect(exec.resumed.at(-1)?.message).toContain("Continue the implementing stage");
  expect((await second()).nudges).toBe(0);
  expect((await second()).handedOver).toBe("implementing");
  // Still not on the stage's model after the handover: an ordinary nudge, never a loop.
  exec.emit(key, { kind: "result", ok: true, sessionId: "s2", error: null });
  await orch.pump();
  expect(exec.resumed.at(-1)?.message).toContain("without reporting");
});

test("a stage with its own effort continues the session at that effort, once, and the job starts with the Settings efforts", async () => {
  gh.file(app, { title: "Third", labels: ["factory"] });
  await orch.tick();
  const key = "Lucaas27/my-app#2";
  const third = async () => parseStatus((await gh.comments(app, 2)).find((c) => c.body.includes("software-factory:status"))!.body)!;
  expect((await third()).efforts).toMatchObject({ triage: "low", implementing: "high" });
  exec.emit(key, { kind: "session", sessionId: "s3", model: (await third()).model, effort: "low" }, report({ stage: "implementing", summary: "x" }), { kind: "result", ok: true, sessionId: "s3", error: null });
  await orch.pump();
  expect(exec.resumed.at(-1)?.message).toContain("Continue the implementing stage");
  expect(exec.resumed.at(-1)?.message).toContain("high effort");
  expect((await third()).nudges).toBe(0);
});

test("a job that reaches its spend limit is stopped and handed over", async () => {
  expect((await status()).budgetUsd).toBe(20);
  const usage = (costUsd: number) => ({ kind: "usage" as const, inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, costUsd });
  exec.emit(KEY, report({ stage: "implementing", summary: "x" }), usage(12));
  await orch.pump();
  expect(stageOf(await labels())).toBe("implementing");
  exec.emit(KEY, usage(9), report({ stage: "verifying", summary: "too late" }));
  await orch.pump();
  expect(stageOf(await labels())).toBe("failed");
  expect(exec.stopped).toContain(KEY);
  expect((await gh.comments(app, 1)).some((c) => c.body.includes("spend limit of $20"))).toBe(true);
});

test("verifying can send work back three times; the fourth stops the job", async () => {
  exec.emit(KEY, report({ stage: "implementing", summary: "x" }));
  for (let i = 0; i < 3; i++) exec.emit(KEY, report({ stage: "verifying", summary: "v" }), report({ stage: "implementing", summary: "criterion 2 unmet" }));
  await orch.pump();
  expect(stageOf(await labels())).toBe("implementing");
  exec.emit(KEY, report({ stage: "verifying", summary: "v" }), report({ stage: "implementing", summary: "again" }));
  await orch.pump();
  expect(stageOf(await labels())).toBe("failed");
  expect(exec.stopped).toContain(KEY);
});

test("no per-stage models unless Settings choose them", async () => {
  const s = await status();
  expect(s.stageModels).toEqual({});
});

test("a PR that keeps breaking the rules is sent back three times, then handed over", async () => {
  gh.openPull(app, { number: 7, title: "Add export", body: "Adds it", branch: "factory/1", headSha: "abc", commitMessages: ["wip"] });
  const pr = report({ stage: "pr", summary: "Opened", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "CSV export" } });
  for (let i = 1; i <= 3; i++) {
    exec.emit(KEY, pr);
    await orch.pump();
    expect(stageOf(await labels())).toBe("implementing");
  }
  exec.emit(KEY, pr);
  await orch.pump();
  expect(stageOf(await labels())).toBe("failed");
  expect(exec.resumed.filter((r) => r.message.includes("can't accept this PR"))).toHaveLength(3);
});

test("a run stopped by the usage limit pauses, blocks new work, then continues the same session", async () => {
  let clock = Date.now();
  const timed = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(clock));
  const resetsAt = new Date(clock + 60 * 60_000).toISOString();
  exec.emit(KEY, { kind: "session", sessionId: "s1", model: null }, report({ stage: "implementing", summary: "Adding export" }), { kind: "limited", resetsAt }, { kind: "result", ok: false, sessionId: "s1", error: "Claude AI usage limit reached" });
  gh.file(app, { title: "Another", labels: ["factory"] });
  const paused = await timed.tick();
  expect(stageOf(await labels())).toBe("implementing");
  expect((await status()).pausedUntil).toBe(resetsAt);
  expect(paused.claimed).toEqual([]);
  expect((await gh.comments(app, 1)).some((c) => c.body.includes("usage limit was reached"))).toBe(true);
  expect(exec.resumed).toEqual([]);

  clock += 61 * 60_000;
  const after = await timed.tick();
  expect(after.resumed).toEqual([KEY]);
  expect(exec.resumed.at(-1)!.message).toContain("usage limit has reset");
  expect((await status()).pausedUntil).toBeNull();
  expect(stageOf(await labels())).toBe("implementing");
});

test("a run that died is continued once instead of failing", async () => {
  exec.emit(KEY, { kind: "session", sessionId: "s1", model: null }, report({ stage: "implementing", summary: "Adding export" }), { kind: "result", ok: false, sessionId: "s1", error: "the agent exited without finishing: killed" });
  await orch.pump();
  expect(stageOf(await labels())).toBe("implementing");
  expect(exec.resumed.at(-1)!.message).toContain("interrupted");
  exec.emit(KEY, { kind: "result", ok: false, sessionId: "s1", error: "the agent exited without finishing: killed" });
  await orch.pump();
  expect(stageOf(await labels())).toBe("failed");
});
