import { beforeEach, describe, expect, test } from "bun:test";
import { parseStatus, stageOf } from "@factory/shared";
import { configSchema } from "../src/config";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { Orchestrator } from "../src/loop";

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
  await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({ models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
  exec = new NullExecutor();
  clock = Date.parse("2026-12-07T12:00:00Z");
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

  test("labels pick the harness, executor and model", async () => {
    gh.file(app, { title: "x", labels: ["factory", "harness:codex", "runs-on:box"] });
    await orch().tick();
    const status = await statusOf(1);
    expect(status.harness).toBe("codex");
    expect(status.executor).toBe("box");
    expect(status.model).toBe(config.defaults.models.codex);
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

  test("a second orchestrator waits while the lease is held", async () => {
    gh.file(app, { title: "x", labels: ["factory"] });
    await orch("mac").tick();
    gh.file(app, { title: "y", labels: ["factory"] });
    const standby = await orch("host").tick();
    expect(standby.leader).toBe(false);
    expect(standby.claimed).toEqual([]);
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
});

test("the control issue is created once and pinned", async () => {
  await orch().tick();
  await orch().tick();
  const controls = [...gh.issues.values()].filter((i) => i.title === "Factory control");
  expect(controls).toHaveLength(1);
  expect(gh.pinned.size).toBe(1);
});
