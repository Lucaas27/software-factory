import { beforeEach, describe, expect, test } from "bun:test";
import { parseStatus, retryLabels, stageOf, withStage } from "@factory/shared";
import { configSchema } from "../src/config";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { Orchestrator } from "../src/loop";
import { ClaimLost, IssueSource } from "../src/source/issues";

const app = { owner: "Lucaas27", repo: "my-app" };
const control = { owner: "Lucaas27", repo: "software-factory" };
const config = configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory", maxInFlight: 2 });

let gh: FakeGitHub;
let exec: NullExecutor;
let clock: number;
const orch = (name = "mac") => new Orchestrator(gh, config, { local: exec, box: exec }, name, "test", () => new Date(clock));
const statusOf = async (n: number) => parseStatus((await gh.comments(app, n)).find((c) => c.body.includes("software-factory:status"))!.body)!;

beforeEach(async () => {
  gh = new FakeGitHub([app, control]);
  await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({ maxInFlight: 2, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
  exec = new NullExecutor();
  clock = Date.parse("2026-12-07T12:00:00Z");
});

describe("queueing existing issues", () => {
  const intake = async () => new Control(gh, control).saveSettings({ maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false, intake: "all" } } });

  test("a repo that queues every open issue picks up ones filed before it was enabled, oldest first", async () => {
    gh.file(app, { title: "old one" });
    gh.file(app, { title: "old two" });
    gh.file(app, { title: "an idea", labels: ["factory:idea"] });
    gh.file(app, { title: "skipped", labels: ["factory:skip"] });
    await intake();
    const report = await orch().tick();
    expect(report.intake).toEqual(["Lucaas27/my-app: queued #1, #2"]);
    expect(report.claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await gh.issue(app, 2)).labels).toContain("factory");
    expect((await gh.issue(app, 3)).labels).not.toContain("factory");
    expect((await gh.issue(app, 4)).labels).not.toContain("factory");
  });

  test("an issue the factory finished or failed is not queued again", async () => {
    gh.file(app, { title: "failed", labels: ["factory:failed"] });
    await intake();
    const report = await orch().tick();
    expect(report.intake).toBeUndefined();
    expect(report.claimed).toEqual([]);
  });

  test("without the setting, unlabelled issues stay out", async () => {
    gh.file(app, { title: "old" });
    const report = await orch().tick();
    expect(report.claimed).toEqual([]);
    expect((await gh.issue(app, 1)).labels).not.toContain("factory");
  });

  test("queued issues wait at full capacity without taking a slot, then start in order", async () => {
    for (let i = 0; i < 3; i++) gh.file(app, { title: `t${i}` });
    await intake();
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    // #1 holds the only slot; #2 and #3 are queued by intake but never claimed or started.
    expect((await gh.issue(app, 2)).labels).toContain("factory");
    expect((await gh.issue(app, 3)).labels).toContain("factory");
    expect((await orch().tick()).claimed).toEqual([]);
    expect(exec.started.map((s) => s.key)).toEqual(["Lucaas27/my-app#1"]);
    // Capacity frees when #1 is done: #2 goes next, #3 still waits.
    const done = await gh.issue(app, 1);
    await gh.setLabels(app, 1, done.labels.filter((l) => !l.startsWith("factory")).concat("factory:done"));
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#2"]);
    expect((await gh.issue(app, 3)).labels).not.toContain("factory:queued");
  });

  test("jobs waiting on the owner or at a PR do not take a slot", async () => {
    await new Control(gh, control).saveSettings({ maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    for (let i = 0; i < 2; i++) gh.file(app, { title: `t${i}`, labels: ["factory"] });
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    // #1 now waits on the owner: it has no agent running, so #2 gets the slot.
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#2"]);
  });

  test("a running job keeps running when an answered job arrives at full capacity, and the answer waits for a slot", async () => {
    await new Control(gh, control).saveSettings({ maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    for (let i = 0; i < 2; i++) gh.file(app, { title: `t${i}`, labels: ["factory"] });
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#2"]);
    // The owner answers #1 while #2 holds the only slot: #2 is not paused, and #1 does not start over capacity.
    gh.say(app, 1, "Lucaas27", "CSV please");
    const answered = await orch().tick();
    expect(answered.resumed).toEqual([]);
    expect(answered.paused).toBeUndefined();
    expect(stageOf((await gh.issue(app, 2)).labels)).not.toBe("paused");
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("waiting");
    // #2 finishes: the answered #1 takes the free slot before anything queued.
    await source.moveStage((await source.job(app, 2))!, "done");
    const freed = await orch().tick();
    expect(freed.resumed).toEqual(["Lucaas27/my-app#1"]);
    expect(freed.claimed).toEqual([]);
  });

  test("queue order is by issue number, not by when each issue was last touched", async () => {
    await new Control(gh, control).saveSettings({ maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    for (let i = 0; i < 2; i++) gh.file(app, { title: `t${i}`, labels: ["factory"] });
    // Touching #1 after both were queued must not push it behind #2.
    await gh.setLabels(app, 1, (await gh.issue(app, 1)).labels);
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
  });

  test("a large backlog is labelled in batches", async () => {
    for (let i = 0; i < 30; i++) gh.file(app, { title: `i${i}` });
    await intake();
    const first = await orch().tick();
    expect(first.intake![0]).toContain("(5 more next)");
    const second = await orch().tick();
    expect(second.intake![0]).toBe("Lucaas27/my-app: queued #26, #27, #28, #29, #30");
  });
});

describe("claiming", () => {
  test("a labelled issue is claimed once, queued and started", async () => {
    gh.file(app, { title: "Export CSV", labels: ["factory"] });
    const first = await orch().tick();
    expect(first.leader).toBe(true);
    expect(first.claimed).toEqual(["Lucaas27/my-app#1"]);
    const issue = await gh.issue(app, 1);
    expect(stageOf(issue.labels)).toBe("queued");
    expect(issue.assignees).toContain("Lucaas27");
    const status = await statusOf(1);
    expect(status.attempt).toBe(1);
    expect(status.harness).toBe("claude");
    expect(exec.started.map((s) => s.key)).toEqual(["Lucaas27/my-app#1"]);
    expect(exec.started[0]!.prompt).toContain("Branch: `<type>/1-export-csv`");
    expect((await orch().tick()).claimed).toEqual([]);
  });

  test("labels pick the harness, executor and model; a Codex job can go to a Box too", async () => {
    gh.file(app, { title: "x", labels: ["factory", "harness:codex", "runs-on:box"] });
    gh.file(app, { title: "y", labels: ["factory", "runs-on:box"] });
    await orch().tick();
    const status = await statusOf(1);
    expect(status.harness).toBe("codex");
    expect(status.executor).toBe("box");
    expect(status.model).toBe(config.defaults.models.codex);
    expect((await statusOf(2)).executor).toBe("box");
  });

  test("a job started in a Box has its Box id in the status", async () => {
    exec.boxId = () => "box-abc";
    gh.file(app, { title: "x", labels: ["factory", "runs-on:box"] });
    await orch().tick();
    expect((await statusOf(1)).boxId).toBe("box-abc");
  });

  test("a ChatGPT login serves one Codex job at a time; Claude jobs go ahead of a waiting one", async () => {
    gh.file(app, { title: "a", labels: ["factory", "harness:codex"] });
    gh.file(app, { title: "b", labels: ["factory", "harness:codex"] });
    gh.file(app, { title: "c", labels: ["factory"] });
    const first = await orch().tick();
    expect(first.claimed).toEqual(["Lucaas27/my-app#1", "Lucaas27/my-app#3"]);
    expect((await statusOf(3)).harness).toBe("claude");
    exec.running.add("Lucaas27/my-app#1");
    expect((await orch().tick()).claimed).toEqual([]);
  });

  test("each harness gets its own per-stage models; a model label beats them", async () => {
    await new Control(gh, control).saveSettings({
      models: {},
      stageModels: { implementing: "claude-opus-5-5" },
      codexStageModels: { implementing: "gpt-6.2-astra" },
      repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } },
    });
    gh.file(app, { title: "a", labels: ["factory"] });
    gh.file(app, { title: "b", labels: ["factory", "harness:codex"] });
    await orch().tick();
    expect((await statusOf(1)).stageModels).toEqual({ implementing: "claude-opus-5-5" });
    expect((await statusOf(2)).stageModels).toEqual({ implementing: "gpt-6.2-astra" });
  });

  test("the Settings harness and models are used, whatever the orchestrator's own defaults say", async () => {
    await new Control(gh, control).saveSettings({ harness: "codex", models: { codex: "gpt-6-luna" }, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    const status = await statusOf(1);
    expect(status.harness).toBe("codex");
    expect(status.model).toBe("gpt-6-luna");
  });

  test("a harness left over on a repository no longer overrides Settings", async () => {
    await new Control(gh, control).saveSettings({ harness: "codex", repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false, harness: "claude" } } } as never);
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    expect((await statusOf(1)).harness).toBe("codex");
  });

  test("never more than maxInFlight", async () => {
    for (let i = 0; i < 3; i++) gh.file(app, { title: `t${i}`, labels: ["factory"] });
    expect((await orch().tick()).claimed).toHaveLength(2);
    expect((await orch().tick()).claimed).toHaveLength(0);
  });

  test("the panel's jobs-at-once setting overrides the local limit", async () => {
    await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({ maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    for (let i = 0; i < 3; i++) gh.file(app, { title: `t${i}`, labels: ["factory"] });
    expect((await orch().tick()).claimed).toHaveLength(1);
    expect((await orch().tick()).claimed).toHaveLength(0);
  });

  test("a second orchestrator claims its own jobs while the lease is held, and only the holder runs housekeeping", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch("mac").tick();
    gh.file(app, { title: "y", labels: ["factory"] });
    const standby = await orch("host").tick();
    expect(standby.leader).toBe(false);
    expect(standby.claimed).toEqual(["Lucaas27/my-app#2"]);
    clock += 10 * 60_000; // lease expired
    expect((await orch("host").tick()).leader).toBe(true);
  });

  test("back-to-back ticks don't rewrite the heartbeat or renew a fresh lease", async () => {
    const o = orch();
    await o.tick();
    let edits = 0;
    const update = gh.updateComment.bind(gh);
    gh.updateComment = async (...args) => {
      edits++;
      return update(...args);
    };
    clock += 5_000;
    expect((await o.tick()).leader).toBe(true);
    expect(edits).toBe(0);
    clock += 2 * 60_000; // heartbeat getting old and lease past half: both written again
    await o.tick();
    expect(edits).toBe(2);
  });

  test("a disabled repo is skipped", async () => {
    await new Control(gh, control).saveSettings({ models: {}, repos: { "Lucaas27/my-app": { enabled: false, merge: "off", requireBugbot: false } } });
    gh.file(app, { title: "x", labels: ["factory"] });
    expect((await orch().tick()).claimed).toEqual([]);
  });
});

describe("stopping and retrying", () => {
  test("removing the label stops the job; re-adding it starts attempt 2", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    gh.edit(app, 1, { labels: (await gh.issue(app, 1)).labels.filter((l) => l !== "factory") });
    expect((await orch().tick()).stopped).toEqual(["Lucaas27/my-app#1"]);
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("stopped");
    gh.edit(app, 1, { labels: [...(await gh.issue(app, 1)).labels, "factory"] });
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await statusOf(1)).attempt).toBe(2);
  });

  test("a failed job the owner retries is queued at once and claimed on the next tick", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    // What the orchestrator does when an attempt fails: stage failed, trigger removed.
    const current = await gh.issue(app, 1);
    gh.edit(app, 1, { labels: withStage(current.labels.filter((l) => l !== "factory"), "failed") });
    gh.edit(app, 1, { labels: retryLabels((await gh.issue(app, 1)).labels) });
    expect(stageOf((await gh.issue(app, 1)).labels)).toBeNull();
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await statusOf(1)).attempt).toBe(2);
    expect(stageOf((await gh.issue(app, 1)).labels)).not.toBe("failed");
  });

  test("closing the issue stops the job", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    gh.edit(app, 1, { state: "closed" });
    expect((await orch().tick()).stopped).toEqual(["Lucaas27/my-app#1"]);
  });
});

describe("questions", () => {
  test("an owner's reply resumes the job; others' comments don't", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    // The agent asks (milestone 3 does this from the run's report_stage call).
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("waiting");

    gh.say(app, 1, "stranger", "use JSON");
    expect((await orch().tick()).resumed).toEqual([]);
    gh.say(app, 1, "Lucaas27", "CSV please");
    expect((await orch().tick()).resumed).toEqual(["Lucaas27/my-app#1"]);
    expect(exec.resumed[0]!.message).toContain("CSV please");
    expect(exec.resumed[0]!.message).not.toContain("JSON");
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("triage");
    expect((await orch().tick()).resumed).toEqual([]);
  });

  test("a question-only reply is answered by the waiting session, with no stage change", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");

    gh.say(app, 1, "Lucaas27", "What does XLSX do better than CSV?");
    expect((await orch().tick()).resumed).toEqual(["Lucaas27/my-app#1"]);
    expect(exec.resumed).toHaveLength(1);
    expect(exec.resumed[0]!.message).toContain("replied with a question, not a change");
    expect(exec.resumed[0]!.message).toContain("What does XLSX do better than CSV?");
    // The job never leaves waiting: no triage, implementing or verifying stage is entered.
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("waiting");
    // The same question isn't answered twice.
    expect((await orch().tick()).resumed).toEqual([]);
  });

  test("a reply that changes the work still goes back to triage", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");

    gh.say(app, 1, "Lucaas27", "Use XLSX, and add a header row?");
    expect((await orch().tick()).resumed).toEqual(["Lucaas27/my-app#1"]);
    expect(exec.resumed[0]!.message).toContain("The owner answered");
    expect(exec.resumed[0]!.message).not.toContain("replied with a question");
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("triage");
  });

  test("a job waiting for the owner doesn't keep the machine busy", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    const o = orch();
    await o.tick(); // claims and starts it
    await o.tick();
    expect(o.busy).toBe(true);
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["Lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");
    await o.tick();
    expect(o.busy).toBe(false);
  });

  test("an owner's reply counts whatever the case of their login", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch().tick();
    const { IssueSource } = await import("../src/source/issues");
    const source = new IssueSource(gh, ["lucaas27"], "mac");
    await source.ask((await source.job(app, 1))!, "CSV or XLSX?", "Format unclear");
    gh.say(app, 1, "Lucaas27", "CSV please");
    const plan = await source.replies((await source.job(app, 1))!);
    expect(plan.kind).toBe("resume");
  });
});

test("the control issue is created once and pinned", async () => {
  await orch().tick();
  await orch().tick();
  const controls = [...gh.issues.values()].filter((i) => i.title === "Factory control");
  expect(controls).toHaveLength(1);
  expect(gh.pinned.size).toBe(1);
});

describe("machines that go away", () => {
  const settings = { maxInFlight: 1, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off" as const, requireBugbot: false } } };
  // A panel that knows which machines are joined; the rest comes from the control issue.
  const withPanel = (joined: string[]) => {
    const c = new Control(gh, control);
    return { settings: () => c.settings(), beat: c.beat.bind(c), acquireLease: c.acquireLease.bind(c), machines: async () => joined };
  };
  const on = (name: string, joined: string[], executor = exec) => new Orchestrator(gh, config, { local: executor, box: executor }, name, "test", () => new Date(clock), withPanel(joined));

  beforeEach(async () => {
    await new Control(gh, control).saveSettings(settings);
    gh.file(app, { title: "x", labels: ["factory"] });
    await on("mac", ["mac", "host"]).tick();
    clock += 10 * 60_000; // mac's lease runs out
  });

  test("another machine leaves an offline machine's job alone and doesn't count it", async () => {
    gh.file(app, { title: "y", labels: ["factory"] });
    const report = await on("host", ["mac", "host"]).tick();
    expect(report.leader).toBe(true);
    expect(report.claimed).toEqual(["Lucaas27/my-app#2"]);
    expect(report.stopped).toEqual([]);
    expect((await statusOf(1)).orchestrator).toBe("mac");
    expect(stageOf((await gh.issue(app, 1)).labels)).toBe("queued");
  });

  test("a removed machine's job waits until it is retried, then runs elsewhere", async () => {
    expect((await on("host", ["host"]).tick()).stopped).toEqual([]);
    const issue = await gh.issue(app, 1);
    await gh.setLabels(app, 1, [...issue.labels, "factory:retry"]);
    const report = await on("host", ["host"]).tick();
    expect(report.stopped).toEqual(["Lucaas27/my-app#1"]);
    expect(report.claimed).toEqual(["Lucaas27/my-app#1"]);
    const s = await statusOf(1);
    expect([s.orchestrator, s.attempt]).toEqual(["host", 2]);
  });

  test("a machine that joins again stops its agent for an attempt that moved on", async () => {
    const issue = await gh.issue(app, 1);
    await gh.setLabels(app, 1, [...issue.labels, "factory:retry"]);
    await on("host", ["host"]).tick();
    const mac = new NullExecutor();
    mac.live = async () => [{ repo: app, number: 1, attempt: 1 }];
    clock += 1000;
    await on("mac", ["mac", "host"], mac).tick();
    expect(mac.stopped).toEqual(["Lucaas27/my-app#1"]);
  });
});

test("what the agent does goes to the panel's live view, not to the stage logic", async () => {
  const c = new Control(gh, control);
  const sent: { job: string; attempt: number; texts: string[] }[] = [];
  const port = { settings: () => c.settings(), beat: c.beat.bind(c), acquireLease: c.acquireLease.bind(c), activity: async (job: string, attempt: number, lines: { text: string }[]) => void sent.push({ job, attempt, texts: lines.map((l) => l.text) }) };
  const o = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(clock), port);
  gh.file(app, { title: "x", labels: ["factory"] });
  await o.tick();
  exec.emit("Lucaas27/my-app#1", { kind: "activity", text: "Reading the exporter", tool: null, nested: false }, { kind: "activity", text: "bun test", tool: "Bash", nested: false });
  await o.pump();
  expect(sent).toEqual([{ job: "Lucaas27/my-app#1", attempt: 1, texts: ["Reading the exporter", "bun test"] }]);
});

test("a retry starts with what the failed attempt did and why it ended", async () => {
  gh.file(app, { title: "Export CSV", labels: ["factory"] });
  await orch().tick();
  const report = (stage: string, summary: string) => ({ kind: "report" as const, report: { stage, summary } as never, raw: {} });
  exec.emit("Lucaas27/my-app#1", report("triage", "Adds a CSV export button"), report("implementing", "Exporter written, tests failing on dates"), report("failed", "Date parsing breaks on Safari"));
  clock += 60_000;
  await orch().tick();
  expect(stageOf((await gh.issue(app, 1)).labels)).toBe("failed");
  const issue = await gh.issue(app, 1);
  await gh.setLabels(app, 1, [...issue.labels, "factory:retry"]);
  clock += 60_000;
  await orch().tick();
  const s = await statusOf(1);
  expect(s.attempt).toBe(2);
  expect(s.history).toEqual([
    expect.objectContaining({ attempt: 1, ended: "failed", reason: "Date parsing breaks on Safari", steps: ["triage: Adds a CSV export button", "implementing: Exporter written, tests failing on dates", "failed: Date parsing breaks on Safari"] }),
  ]);
  const prompt = exec.started.at(-1)!.prompt;
  expect(prompt).toContain("### Attempt 1: ended in failed");
  expect(prompt).toContain("Why: Date parsing breaks on Safari");
  expect(prompt).toContain(".factory/notes.md");
});

describe("dependencies", () => {
  test("an issue waits for the issues it depends on, then is claimed", async () => {
    gh.file(app, { title: "Backend scaffold", labels: [] }); // #1, not in the factory yet
    gh.file(app, { title: "Viator adapter", body: "Depends on: #1", labels: ["factory"] }); // #2
    const first = await orch().tick();
    expect(first.claimed).toEqual([]);
    expect(first.blocked).toEqual(["Lucaas27/my-app#2 waits for #1"]);
    await gh.setIssueState(app, 1, "closed");
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#2"]);
  });

  test("an unqueued dependency is queued first, the dependent takes no slot and says why", async () => {
    gh.file(app, { title: "Backend scaffold", labels: [] }); // #1, not in the factory
    gh.file(app, { title: "Viator adapter", body: "Depends on: #1", labels: ["factory"] }); // #2
    const first = await orch().tick();
    expect(first.claimed).toEqual([]);
    expect(first.queuedDependencies).toEqual(["#1 for Lucaas27/my-app#2"]);
    expect((await gh.issue(app, 1)).labels).toContain("factory");
    const notes = (await gh.comments(app, 2)).filter((c) => c.body.includes("waits for #1"));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("queued to be built first");
    // Next tick the dependency is claimed; the dependent still holds nothing, and says nothing new.
    const second = await orch().tick();
    expect(second.claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await gh.comments(app, 2)).filter((c) => c.body.includes("waits for #1"))).toHaveLength(1);
    expect((await gh.issue(app, 2)).labels.some((l) => l.startsWith("factory:"))).toBe(false);
  });

  test("a failed dependency is surfaced, not retried by the dependent", async () => {
    gh.file(app, { title: "Backend scaffold", labels: ["factory:failed"] }); // #1
    gh.file(app, { title: "Viator adapter", body: "Depends on: #1", labels: ["factory"] }); // #2
    const t = await orch().tick();
    expect(t.claimed).toEqual([]);
    expect(t.queuedDependencies).toBeUndefined();
    expect((await gh.comments(app, 2))[0]!.body).toContain("#1 was failed");
  });
});

describe("pausing the queue", () => {
  const settings = (queuePaused: boolean) => ({ maxInFlight: 2, queuePaused, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off" as const, requireBugbot: false } } });

  beforeEach(async () => {
    await new Control(gh, control).saveSettings(settings(false));
  });

  test("a paused queue claims nothing, and a resume claims the queued job", async () => {
    gh.file(app, { title: "queued", labels: ["factory"] });
    await new Control(gh, control).saveSettings(settings(true));
    const paused = await orch().tick();
    expect(paused.leader).toBe(true);
    expect(paused.claimed).toEqual([]);
    expect(paused.errors).toEqual([]);
    expect((await gh.issue(app, 1)).labels).not.toContain("factory:queued");
    expect(await gh.comments(app, 1)).toHaveLength(0);

    await new Control(gh, control).saveSettings(settings(false));
    expect((await orch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
  });

  test("a started issue is claimed while the queue is paused; the rest of the queue waits", async () => {
    gh.file(app, { title: "queued", labels: ["factory"] });
    gh.file(app, { title: "started by hand", labels: ["factory", "factory:start"] });
    await new Control(gh, control).saveSettings(settings(true));
    const paused = await orch().tick();
    expect(paused.claimed).toEqual(["Lucaas27/my-app#2"]);
    expect(paused.errors).toEqual([]);
    expect((await gh.issue(app, 2)).labels).not.toContain("factory:start");
    expect((await gh.issue(app, 1)).labels).not.toContain("factory:queued");
  });

  test("a queue paused while jobs run leaves them running and starts nothing new", async () => {
    gh.file(app, { title: "first", labels: ["factory"] });
    const mac = orch();
    expect((await mac.tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    await new Control(gh, control).saveSettings(settings(true));
    gh.file(app, { title: "second", labels: ["factory"] });
    const paused = await mac.tick();
    expect(paused.claimed).toEqual([]);
    expect(paused.stopped).toEqual([]);
    expect(paused.paused).toBeUndefined();
    expect((await statusOf(1)).orchestrator).toBe("mac");
    expect(stageOf((await gh.issue(app, 1)).labels)).not.toBe("stopped");
    expect((await gh.comments(app, 2))).toHaveLength(0);
  });
});

describe("a pause that lands during a tick", () => {
  test("a queue paused after the tick read its settings claims nothing", async () => {
    await new Control(gh, control).saveSettings({ maxInFlight: 2, queuePaused: false, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    gh.file(app, { title: "queued during the pause", labels: ["factory"] });
    const c = new Control(gh, control);
    // The tick's settings snapshot says running; the pause is saved before the claim loop reads it fresh.
    const mac = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(clock), {
      settings: () => c.settings(),
      beat: async () => {},
      acquireLease: (holder, now) => c.acquireLease(holder, now),
      paused: async () => false,
      machines: async () => ["mac"],
      queuePaused: async () => true,
    });
    const report = await mac.tick();
    expect(report.leader).toBe(true);
    expect(report.claimed).toEqual([]);
    expect(report.errors).toEqual([]);
  });
});

describe("pausing one repo's queue", () => {
  const settings = (paused: boolean) => ({ maxInFlight: 2, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off" as const, requireBugbot: false, paused } } });
  const state = { paused: false };
  const pausedOrch = () => {
    const c = new Control(gh, control);
    return new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(clock), {
      settings: () => c.settings(),
      beat: async () => {},
      acquireLease: (holder, now) => c.acquireLease(holder, now),
      paused: async () => false,
      machines: async () => ["mac"],
      // Read fresh, the way the panel answers, so a pause saved mid-tick still holds the claims that follow.
      repoPaused: async () => state.paused,
    });
  };

  beforeEach(async () => {
    state.paused = false;
    await new Control(gh, control).saveSettings(settings(false));
  });

  test("a paused repo's queued job waits, and a resume claims it", async () => {
    gh.file(app, { title: "queued", labels: ["factory"] });
    await new Control(gh, control).saveSettings(settings(true));
    state.paused = true;
    const held = await pausedOrch().tick();
    expect(held.leader).toBe(true);
    expect(held.claimed).toEqual([]);
    expect(held.errors).toEqual([]);
    expect((await gh.issue(app, 1)).labels).not.toContain("factory:queued");

    state.paused = false;
    await new Control(gh, control).saveSettings(settings(false));
    expect((await pausedOrch().tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
  });

  test("the panel's fresh answer holds a claim even when the tick's snapshot says running", async () => {
    gh.file(app, { title: "queued during the pause", labels: ["factory"] });
    const c = new Control(gh, control);
    // The snapshot the tick starts from says running; the pause is saved before the claim loop asks.
    const mac = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(clock), {
      settings: () => c.settings(),
      beat: async () => {},
      acquireLease: (holder, now) => c.acquireLease(holder, now),
      paused: async () => false,
      machines: async () => ["mac"],
      repoPaused: async () => true,
    });
    const report = await mac.tick();
    expect(report.claimed).toEqual([]);
    expect(report.errors).toEqual([]);
  });
});

describe("pausing a machine", () => {
  const settings = { maxInFlight: 2, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off" as const, requireBugbot: false } } };
  const beats: { name: string; paused?: boolean }[] = [];
  const state = { paused: new Set<string>() };
  const as = (name: string) => {
    const c = new Control(gh, control);
    return new Orchestrator(gh, config, { local: exec, box: exec }, name, "test", () => new Date(clock), {
      settings: () => c.settings(),
      beat: async (hb) => void beats.push({ name: hb.name, paused: hb.paused }),
      acquireLease: async (holder, now) => (state.paused.has(name) ? false : c.acquireLease(holder, now)),
      paused: async () => state.paused.has(name),
      machines: async () => ["vps", "mac"],
    });
  };

  beforeEach(async () => {
    await new Control(gh, control).saveSettings(settings);
    beats.length = 0;
    state.paused.clear();
  });

  test("a paused machine claims nothing, still reports in as paused, and another machine takes over", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    state.paused.add("vps");
    const idle = await as("vps").tick();
    expect(idle.leader).toBe(false);
    expect(idle.claimed).toEqual([]);
    expect(beats).toEqual([{ name: "vps", paused: true }]);
    const other = await as("mac").tick();
    expect(other.leader).toBe(true);
    expect(other.claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await statusOf(1)).orchestrator).toBe("mac");
  });

  test("a machine paused while leading lets running jobs finish and stops claiming new ones", async () => {
    gh.file(app, { title: "first", labels: ["factory"] });
    const vps = as("vps");
    expect((await vps.tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    state.paused.add("vps");
    gh.file(app, { title: "second", labels: ["factory"] });
    const paused = await vps.tick();
    expect(paused.claimed).toEqual([]);
    expect(paused.errors).toEqual([]);
    // The job it already runs is still its own, and a resume claims again.
    expect((await statusOf(1)).orchestrator).toBe("vps");
    state.paused.clear();
    expect((await vps.tick()).claimed).toEqual(["Lucaas27/my-app#2"]);
  });
});

describe("machines sharing the queue", () => {
  const settings = { maxInFlight: 2, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off" as const, requireBugbot: false } } };
  const placement = { harness: "claude" as const, model: "claude-sonnet-5-5", executor: "local" as const };
  // Each machine reads its own presence: its pause and claim switch, and the jobs the others run.
  const machine = (name: string, o: { claims?: boolean; busy?: number; paused?: boolean } = {}) => {
    const c = new Control(gh, control);
    return new Orchestrator(gh, config, { local: exec, box: exec }, name, "test", () => new Date(clock), {
      settings: () => c.settings(),
      beat: async () => {},
      acquireLease: (holder, now) => c.acquireLease(holder, now),
      presence: async () => ({ paused: o.paused ?? false, claims: o.claims ?? true, busy: o.busy ?? 0 }),
      machines: async () => ["mac", "oracle"],
    });
  };

  beforeEach(async () => {
    await new Control(gh, control).saveSettings(settings);
  });

  test("a machine with its claim switch off takes no queued job; one that is on does", async () => {
    gh.file(app, { title: "queued", labels: ["factory"] });
    expect((await machine("mac", { claims: false }).tick()).claimed).toEqual([]);
    expect((await machine("oracle").tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await statusOf(1)).orchestrator).toBe("oracle");
  });

  test("one cap covers every machine: jobs the others run count against it", async () => {
    gh.file(app, { title: "a", labels: ["factory"] });
    gh.file(app, { title: "b", labels: ["factory"] });
    gh.file(app, { title: "c", labels: ["factory"] });
    // maxInFlight is 2 and the other machine runs one, so this machine may start one more.
    expect((await machine("mac", { busy: 1 }).tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await machine("oracle", { busy: 2 }).tick()).claimed).toEqual([]);
  });

  test("a claim made from a stale candidate list is refused, so two machines never take one issue", async () => {
    gh.file(app, { title: "one", labels: ["factory"] });
    const stale = { issue: await gh.issue(app, 1), reason: "new" as const };
    expect((await machine("mac").tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    const late = new IssueSource(gh, config.owners, "oracle", () => new Date(clock));
    await expect(late.claim(stale, placement)).rejects.toBeInstanceOf(ClaimLost);
    expect((await statusOf(1)).orchestrator).toBe("mac");
    // The tick treats a lost claim as the other machine's job, not an error.
    expect((await machine("oracle").tick()).errors).toEqual([]);
  });

  test("a job pinned to a machine waits for that machine, and the pin is used up by the claim", async () => {
    gh.file(app, { title: "pinned", labels: ["factory", "machine:oracle"] });
    expect((await machine("mac").tick()).claimed).toEqual([]);
    // A pinned job is claimed even by a machine whose switch is off.
    expect((await machine("oracle", { claims: false }).tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await gh.issue(app, 1)).labels).not.toContain("machine:oracle");
  });

  test("sending a running job to another machine stops it here, and that machine claims it as a retry", async () => {
    gh.file(app, { title: "running", labels: ["factory"] });
    expect((await machine("mac").tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    await gh.setLabels(app, 1, [...(await gh.issue(app, 1)).labels, "machine:oracle"]);

    const sent = await machine("mac").tick();
    expect(sent.stopped).toEqual(["Lucaas27/my-app#1"]);
    const handed = await gh.issue(app, 1);
    expect(handed.labels).toEqual(expect.arrayContaining(["factory", "factory:retry", "machine:oracle"]));
    expect(handed.labels).not.toContain("factory:queued");

    expect((await machine("oracle").tick()).claimed).toEqual(["Lucaas27/my-app#1"]);
    expect((await statusOf(1)).orchestrator).toBe("oracle");
    expect((await statusOf(1)).attempt).toBe(2);
    expect((await gh.issue(app, 1)).labels).not.toContain("machine:oracle");
  });
});
