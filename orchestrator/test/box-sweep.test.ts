import { beforeEach, describe, expect, test } from "bun:test";
import { parseStatus } from "@factory/shared";
import { BOX_GRACE_MS, boxIsOrphaned, parseBoxName, sweepBoxes, type BoxSweeper, type FactoryBox } from "../src/box-sweep";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { configSchema } from "../src/config";
import { Orchestrator } from "../src/loop";
import { IssueSource } from "../src/source/issues";

const app = { owner: "Lucaas27", repo: "my-app" };
const control = { owner: "Lucaas27", repo: "software-factory" };
const config = configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory", maxInFlight: 2 });
const T0 = Date.parse("2026-12-08T12:00:00Z");

let gh: FakeGitHub;
let clock: number;
let source: IssueSource;
let boxes: FactoryBox[];
let removed: string[];
const sweeper = (): BoxSweeper => ({
  factoryBoxes: async () => boxes,
  deleteBox: async (id) => {
    removed.push(id);
  },
});
const tick = () => new Orchestrator(gh, config, { local: new NullExecutor(), box: new NullExecutor() }, "mac", "t", () => new Date(clock));

beforeEach(async () => {
  gh = new FakeGitHub([app, control]);
  await new Control(gh, control).saveSettings({ maxInFlight: 5, models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
  clock = T0;
  source = new IssueSource(gh, ["Lucaas27"], "mac", () => new Date(clock));
  boxes = [];
  removed = [];
});

const claimed = async (labels = ["factory", "runs-on:box"]) => {
  gh.file(app, { title: "x", labels });
  await tick().tick();
  return (await source.job(app, 1))!;
};

test("box names parse back to repo, issue and attempt; others don't", () => {
  expect(parseBoxName("factory-my-app-12-a3")).toEqual({ repo: "my-app", number: 12, attempt: 3 });
  expect(parseBoxName("scratch")).toBeNull();
  expect(parseBoxName(undefined)).toBeNull();
});

describe("boxIsOrphaned", () => {
  test("a live job's Box stays; a finished one's goes after the grace period; an old attempt's goes", async () => {
    const job = await claimed();
    expect(boxIsOrphaned(job, 1, T0 + 10 * BOX_GRACE_MS, BOX_GRACE_MS)).toBe(false);
    const failed = await source.fail(job, "boom");
    expect(boxIsOrphaned(failed, 1, T0 + BOX_GRACE_MS - 1000, BOX_GRACE_MS)).toBe(false);
    expect(boxIsOrphaned(failed, 1, T0 + BOX_GRACE_MS + 1000, BOX_GRACE_MS)).toBe(true);
    // A newer attempt's Box is never an orphan of the older one's job state.
    expect(boxIsOrphaned(failed, 2, T0 + 10 * BOX_GRACE_MS, BOX_GRACE_MS)).toBe(false);
    expect(boxIsOrphaned({ ...job, status: { ...job.status, attempt: 2 } }, 1, T0 + 10 * BOX_GRACE_MS, BOX_GRACE_MS)).toBe(true);
  });

  test("a closed issue's Box goes once the job has been quiet for the grace period", async () => {
    const job = await claimed();
    const closed = { ...job, issue: { ...job.issue, state: "closed" as const } };
    expect(boxIsOrphaned(closed, 1, T0 + 1000, BOX_GRACE_MS)).toBe(false);
    expect(boxIsOrphaned(closed, 1, T0 + BOX_GRACE_MS + 1000, BOX_GRACE_MS)).toBe(true);
  });
});

describe("sweepBoxes", () => {
  test("deletes Boxes of finished and closed jobs, keeps live ones, and ignores Boxes it didn't name", async () => {
    gh.file(app, { title: "live", labels: ["factory", "runs-on:box"] });
    gh.file(app, { title: "failed", labels: ["factory", "runs-on:box"] });
    gh.file(app, { title: "closed", labels: ["factory", "runs-on:box"] });
    await tick().tick();
    await source.fail((await source.job(app, 2))!, "boom");
    gh.edit(app, 3, { state: "closed" });
    boxes = [
      { id: "b-live", name: "factory-my-app-1-a1" },
      { id: "b-failed", name: "factory-my-app-2-a1" },
      { id: "b-closed", name: "factory-my-app-3-a1" },
      { id: "b-other-repo", name: "factory-elsewhere-1-a1" },
      { id: "b-unnamed", name: "somebody's box" },
      { id: "b-no-issue-status", name: "factory-my-app-99-a1" },
    ];
    clock = T0 + BOX_GRACE_MS + 60_000;
    const report = await sweepBoxes(sweeper(), source, [app], clock);
    expect(removed.sort()).toEqual(["b-closed", "b-failed"]);
    expect(report.kept).toBe(3);
    expect(report.errors).toHaveLength(1); // #99 has no issue to read; it stays
  });

  test("a failure on one Box doesn't stop the others, and a Box whose job can't be read stays", async () => {
    gh.file(app, { title: "a", labels: ["factory"] });
    gh.file(app, { title: "b", labels: ["factory"] });
    await tick().tick();
    await source.fail((await source.job(app, 1))!, "x");
    await source.fail((await source.job(app, 2))!, "x");
    boxes = [
      { id: "b1", name: "factory-my-app-1-a1" },
      { id: "b2", name: "factory-my-app-2-a1" },
    ];
    const bad: BoxSweeper = { factoryBoxes: async () => boxes, deleteBox: async (id) => { if (id === "b1") throw new Error("503"); removed.push(id); } };
    const report = await sweepBoxes(bad, source, [app], T0 + BOX_GRACE_MS + 1000);
    expect(removed).toEqual(["b2"]);
    expect(report.errors).toEqual(["factory-my-app-1-a1: 503"]);
  });
});

describe("in the loop", () => {
  test("the leader sweeps at most every ten minutes", async () => {
    gh.file(app, { title: "x", labels: ["factory", "runs-on:box"] });
    const exec = new (class extends NullExecutor {
      factoryBoxes = async () => boxes;
      deleteBox = async (id: string) => {
        removed.push(id);
      };
    })();
    const o = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "t", () => new Date(clock));
    await o.tick();
    await source.fail((await source.job(app, 1))!, "x");
    boxes = [{ id: "b1", name: "factory-my-app-1-a1" }];
    clock = T0 + BOX_GRACE_MS + 60_000;
    await o.tick();
    expect(removed).toEqual(["b1"]);
    boxes = [{ id: "b2", name: "factory-my-app-1-a1" }];
    clock += 60_000;
    await o.tick();
    expect(removed).toEqual(["b1"]); // swept a minute ago
    clock += 10 * 60_000;
    await o.tick();
    expect(removed).toEqual(["b1", "b2"]);
  });

  test("a confirmed stop releases the Box and clears its id from the status", async () => {
    const exec = new NullExecutor();
    exec.boxId = () => "box-abc";
    gh.file(app, { title: "x", labels: ["factory", "runs-on:box"] });
    const o = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "t", () => new Date(clock));
    await o.tick();
    gh.edit(app, 1, { state: "closed" });
    await o.tick();
    expect(exec.cleaned).toEqual(["Lucaas27/my-app#1"]);
    const comment = (await gh.comments(app, 1)).find((c) => c.body.includes("software-factory:status"))!;
    expect(parseStatus(comment.body)!.boxId).toBeNull();
  });
});
