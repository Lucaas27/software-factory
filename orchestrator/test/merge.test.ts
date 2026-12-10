import { beforeEach, describe, expect, test } from "bun:test";
import { parseStatus, stageOf, statusSchema } from "@factory/shared";
import { configSchema } from "../src/config";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { Orchestrator } from "../src/loop";
import { changesNote, changesUi, decide, type PrFacts } from "../src/merge";

const app = { owner: "Lucaas27", repo: "my-app" };
const controlRepo = { owner: "Lucaas27", repo: "software-factory" };
const config = configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory" });
const KEY = "Lucaas27/my-app#1";
const report = (input: Record<string, unknown>) => ({ kind: "report" as const, report: input as never, raw: input });
const green = { passed: ["check"], pending: [], failed: [] };

const status = statusSchema.parse({
  version: 1,
  attempt: 1,
  branch: "feat/1-x",
  harness: "claude",
  model: "m",
  executor: "local",
  orchestrator: "mac",
  pr: 7,
  assessment: { recommendation: "merge", confident: true, interpretation: "x" },
  evidence: { sha: "abc", passed: true, checks: [{ name: "test", exitCode: 0 }] },
  updatedAt: "2026-12-07T12:00:00Z",
});
const facts = (over: Partial<PrFacts> = {}): PrFacts => ({
  pr: { number: 7, url: "", title: "feat: x", body: "Closes #1", branch: "feat/1-x", headSha: "abc", state: "open", merged: false, commitMessages: [], baseBranch: "main", mergeable: true },
  checks: green,
  files: ["src/x.ts"],
  labels: ["factory", "factory:pr"],
  mode: "confident",
  requireBugbot: false,
  bugbot: { reviewed: false, findings: 0 },
  status,
  ...over,
});

describe("decide", () => {
  test("confident mode merges when every condition holds", () => {
    expect(decide(facts())).toEqual({ kind: "merge", why: "confident" });
  });
  test("CI blocked by GitHub billing holds the job without sending the agent back", () => {
    const blocked = { passed: [], pending: [], failed: [], blocked: ["ci"] };
    const d = decide(facts({ checks: blocked }));
    expect(d.kind).toBe("wait");
    expect(d.kind === "wait" && d.reasons.join(" ")).toContain("GitHub billing blocked CI (ci)");
    expect(d.kind === "wait" && d.reasons.join(" ")).not.toContain("checks failing");
    expect(decide(facts({ checks: blocked, labels: ["factory", "factory:pr", "factory:merge-approved"] })).kind).toBe("wait");
  });
  test("each missing condition hands over with its reason", () => {
    const cases: [Partial<PrFacts>, string][] = [
      [{ checks: { passed: [], pending: [], failed: ["ci"] } }, "checks failing: ci"],
      [{ checks: { passed: [], pending: [], failed: [] } }, "no CI checks ran"],
      [{ labels: ["factory", "merge:handover"] }, "merge:handover"],
      [{ status: { ...status, assessment: { ...status.assessment!, confident: false, reason: "touches billing" } } }, "touches billing"],
      [{ status: { ...status, evidence: { sha: "old", passed: true, checks: [] } } }, "older commit"],
      [{ status: { ...status, evidence: null } }, "didn't run the factory's verify"],
      [{ status: { ...status, assessment: { ...status.assessment!, acceptance: [{ criterion: "exports CSV", met: false, evidence: "" }] } } }, "acceptance criteria not met: exports CSV"],
      [{ status: { ...status, evidence: { sha: "abc", passed: false, checks: [] } } }, "verify run failed"],
      [{ requireBugbot: true }, "Bugbot hasn't reviewed"],
      [{ requireBugbot: true, bugbot: { reviewed: true, findings: 2 } }, "2 findings"],
      [{ files: ["app/page.tsx"] }, "no screenshots"],
    ];
    for (const [over, reason] of cases) {
      const d = decide(facts(over));
      expect(d.kind).toBe("handover");
      expect(d.kind === "handover" && d.reasons.join("\n")).toContain(reason);
    }
  });
  test("pending CI waits instead of handing over", () => {
    expect(decide(facts({ checks: { passed: [], pending: ["ci"], failed: [] } })).kind).toBe("wait");
    expect(decide(facts({ pr: { ...facts().pr, mergeable: null } })).kind).toBe("wait");
  });
  test("an owner's approval merges once CI is green, whatever the mode", () => {
    const approved = ["factory", "factory:pr", "factory:merge-approved"];
    expect(decide(facts({ mode: "off", labels: approved, status: { ...status, assessment: null } }))).toEqual({ kind: "merge", why: "approved" });
    expect(decide(facts({ mode: "off", labels: approved, checks: { passed: [], pending: [], failed: ["ci"] } })).kind).toBe("wait");
  });
  test("off never merges by itself; trial says what it would have done", () => {
    expect(decide(facts({ mode: "off" }))).toEqual({ kind: "handover", trial: false, wouldMerge: false, reasons: [] });
    expect(decide(facts({ mode: "trial" }))).toEqual({ kind: "handover", trial: true, wouldMerge: true, reasons: [] });
  });
  test("merged, closed, changes requested and conflicts come first", () => {
    expect(decide(facts({ pr: { ...facts().pr, merged: true, state: "closed" } })).kind).toBe("merged");
    expect(decide(facts({ pr: { ...facts().pr, state: "closed" } })).kind).toBe("closed");
    expect(decide(facts({ labels: ["factory:changes-requested"] })).kind).toBe("changes");
    expect(decide(facts({ pr: { ...facts().pr, mergeable: false } })).kind).toBe("conflict");
  });
  test("UI files are spotted, tests aren't", () => {
    expect(changesUi(["web/app/page.tsx"])).toBe(true);
    expect(changesUi(["web/app/page.test.tsx", "src/x.ts", "styles/test/x.css"])).toBe(false);
  });
  test("the owner's latest changes note is found", () => {
    const c = (id: number, author: string, body: string, isBot = false) => ({ id, author, body, createdAt: "", isBot });
    expect(changesNote([c(1, "Lucaas27", "Changes requested:\n\nold"), c(2, "someone", "Changes requested: nope"), c(3, "lucaas27", "Changes requested:\n\nUse tabs")], ["Lucaas27"])).toBe("Use tabs");
    expect(changesNote([], ["Lucaas27"])).toContain("review comments");
  });
});

describe("in the loop", () => {
  let gh: FakeGitHub;
  let exec: NullExecutor;
  let orch: Orchestrator;
  const labels = async () => (await gh.issue(app, 1)).labels;
  const statusNow = async () => parseStatus((await gh.comments(app, 1)).find((c) => c.body.includes("software-factory:status"))!.body)!;
  const setMode = async (merge: "off" | "trial" | "confident") => {
    const control = new Control(gh, controlRepo);
    const settings = await control.settings();
    await control.saveSettings({ ...settings, repos: { "Lucaas27/my-app": { enabled: true, merge, requireBugbot: false } } });
  };

  beforeEach(async () => {
    gh = new FakeGitHub([app, controlRepo]);
    await new Control(gh, { owner: "Lucaas27", repo: "software-factory" }).saveSettings({ models: {}, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
    exec = new NullExecutor();
    orch = new Orchestrator(gh, config, { local: exec, box: exec }, "mac", "test", () => new Date(gh.clock));
    gh.file(app, { title: "Export CSV", labels: ["factory"] });
    await orch.tick();
    gh.openPull(app, { number: 7, title: "feat: add csv export", body: "Closes #1", branch: "feat/1-export-csv", headSha: "def", commitMessages: ["feat(export): add csv\n\nRefs #1"] });
    gh.files.set("Lucaas27/my-app#7", ["src/export.ts"]);
    exec.emit(KEY, { kind: "verify-call", id: "v1" }, { kind: "evidence", toolUseId: "v1", evidence: { sha: "def", passed: true, clean: true, checks: [{ name: "test", exitCode: 0 }] } });
    exec.emit(KEY, report({ stage: "pr", summary: "Opened", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "CSV export" } }));
    await orch.pump();
    expect(stageOf(await labels())).toBe("pr");
  });

  test("off mode leaves the PR alone until the owner approves, then merges and finishes", async () => {
    gh.checksBy.set("def", green);
    await orch.tick();
    expect(gh.merges).toEqual([]);
    gh.edit(app, 1, { labels: [...(await labels()), "factory:merge-approved"] });
    const r = await orch.tick();
    expect(r.merged).toEqual([KEY]);
    expect(gh.merges).toEqual([{ key: "Lucaas27/my-app#7", sha: "def", title: "feat: add csv export (#7)" }]);
    expect(stageOf(await labels())).toBe("done");
    expect(await labels()).not.toContain("factory:merge-approved");
  });

  test("confident mode merges a green PR by itself", async () => {
    await setMode("confident");
    gh.checksBy.set("def", { passed: [], pending: ["ci"], failed: [] });
    await orch.tick();
    expect(gh.merges).toEqual([]);
    gh.checksBy.set("def", green);
    await orch.tick();
    expect(gh.merges).toHaveLength(1);
    expect((await statusNow()).timeline.at(-1)?.summary).toContain("every merge condition held");
  });

  test("trial mode notes what it would have done, once per commit", async () => {
    await setMode("trial");
    gh.checksBy.set("def", green);
    await orch.tick();
    await orch.tick();
    const notes = (await gh.comments(app, 1)).filter((c) => c.body.startsWith("Trial:"));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("would have merged");
    expect(gh.merges).toEqual([]);
  });

  test("requested changes go back to the agent with the owner's note", async () => {
    gh.say(app, 1, "Lucaas27", "Changes requested:\n\nAlso export TSV");
    gh.edit(app, 1, { labels: [...(await labels()), "factory:changes-requested"] });
    await orch.tick();
    expect(stageOf(await labels())).toBe("implementing");
    expect(await labels()).not.toContain("factory:changes-requested");
    expect(exec.resumed.at(-1)!.message).toContain("Also export TSV");
  });

  test("a conflict sends the agent back to merge main", async () => {
    gh.pulls.set("Lucaas27/my-app#7", { ...(await gh.pullRequest(app, 7)), mergeable: false });
    await orch.tick();
    expect(stageOf(await labels())).toBe("implementing");
    expect(exec.resumed.at(-1)!.message).toContain("merge `origin/main`");
  });

  test("conflicts are sent back three times, then the job is handed over", async () => {
    const backToPr = async () => {
      exec.emit(KEY, report({ stage: "pr", summary: "Merged main", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "CSV export" } }));
      await orch.pump();
    };
    gh.pulls.set("Lucaas27/my-app#7", { ...(await gh.pullRequest(app, 7)), mergeable: false });
    for (let i = 1; i <= 3; i++) {
      await orch.tick();
      expect(stageOf(await labels())).toBe("implementing");
      expect((await statusNow()).sendBacks.conflict).toBe(i);
      await backToPr();
    }
    await orch.tick();
    expect(stageOf(await labels())).toBe("failed");
    expect(exec.resumed.filter((r) => r.message.includes("conflicts"))).toHaveLength(3);
  });

  test("red CI is watched by the factory and sent back twice, once per commit", async () => {
    gh.checksBy.set("def", { passed: [], pending: [], failed: ["test"] });
    await orch.tick();
    expect(stageOf(await labels())).toBe("implementing");
    expect(exec.resumed.at(-1)!.message).toContain("CI failed on PR #7");
    const backWith = async (sha: string) => {
      gh.pulls.set("Lucaas27/my-app#7", { ...(await gh.pullRequest(app, 7)), headSha: sha });
      gh.checksBy.set(sha, { passed: [], pending: [], failed: ["test"] });
      exec.emit(KEY, report({ stage: "pr", summary: "Fixed", prUrl: "https://github.com/Lucaas27/my-app/pull/7", assessment: { recommendation: "merge", confident: true, interpretation: "CSV export" } }));
      await orch.pump();
      await orch.tick();
    };
    await backWith("def"); // same commit: not sent again
    expect(stageOf(await labels())).toBe("pr");
    await backWith("e2");
    expect(stageOf(await labels())).toBe("implementing");
    await backWith("e3"); // third red run: left to the owner
    expect(stageOf(await labels())).toBe("pr");
    expect(exec.resumed.filter((r) => r.message.includes("CI failed"))).toHaveLength(2);
  });

  test("a merge done by hand, which closes the issue, finishes the job instead of stopping it", async () => {
    gh.pulls.set("Lucaas27/my-app#7", { ...(await gh.pullRequest(app, 7)), state: "closed", merged: true });
    gh.edit(app, 1, { state: "closed" });
    await orch.tick();
    expect(stageOf(await labels())).toBe("done");
    expect(exec.stopped).toEqual([]);
  });

  test("evidence counts only from the factory's own verify call", async () => {
    expect((await statusNow()).evidence?.sha).toBe("def");
    exec.emit(KEY, { kind: "evidence", toolUseId: "echoed-by-bash", evidence: { sha: "zzz", passed: true, clean: true, checks: [] } });
    await orch.pump();
    expect((await statusNow()).evidence?.sha).toBe("def");
  });

  test("a merge that turns main red is reverted, and the issue reopens as failed", async () => {
    gh.checksBy.set("def", green);
    gh.edit(app, 1, { labels: [...(await labels()), "factory:merge-approved"] });
    await orch.tick();
    expect(stageOf(await labels())).toBe("done");
    const merged = (await statusNow()).merged!;
    expect(merged.sha).toBe("merge-7");
    gh.edit(app, 1, { state: "closed" }); // Closes #1
    gh.checksBy.set("merge-7", { passed: [], pending: ["ci"], failed: [] });
    expect((await orch.tick()).reverted).toEqual([]);
    gh.checksBy.set("merge-7", { passed: [], pending: [], failed: ["ci"] });
    expect((await orch.tick()).reverted).toEqual([KEY]);
    expect(gh.reverts).toEqual([{ repo: "Lucaas27/my-app", sha: "merge-7", branch: "revert/1-merge-7", message: "revert: feat: add csv export\n\nThis reverts commit merge-7.\n\nRefs #1" }]);
    expect(gh.merges.at(-1)!.title).toBe("revert: feat: add csv export (#100)");
    const issue = await gh.issue(app, 1);
    expect(issue.state).toBe("open");
    expect(stageOf(issue.labels)).toBe("failed");
    expect((await statusNow()).merged?.reverted).toBe(true);
    expect((await orch.tick()).reverted).toEqual([]);
  });

  test("a green merge ends the watch without reverting", async () => {
    gh.checksBy.set("def", green);
    gh.edit(app, 1, { labels: [...(await labels()), "factory:merge-approved"] });
    await orch.tick();
    gh.checksBy.set("merge-7", green);
    await orch.tick();
    expect((await statusNow()).merged?.watchEnded).toBe(true);
    expect(gh.reverts).toEqual([]);
  });
});

describe("UI changes need a browser check", () => {
  const browserChecked = { checked: true, tool: "playwright 1.x", pages: ["/settings"], notChecked: "" };
  const withBrowser = (browser: typeof browserChecked | typeof browserNotChecked | null) => ({
    status: { ...status, assessment: { ...status.assessment!, browser, screenshots: [{ url: "https://x/s.png", caption: "settings" }] } },
  });
  const browserNotChecked = { checked: false, tool: "", pages: [], notChecked: "no browser could start" };

  test("a UI change without a browser check is handed over, with the reason", () => {
    const d = decide(facts({ files: ["app/page.tsx"], ...withBrowser(null) }));
    expect(d.kind).toBe("handover");
    expect(JSON.stringify(d)).toContain("didn't check them in a browser");
  });
  test("a UI change with a browser check and screenshots can merge", () => {
    expect(decide(facts({ files: ["app/page.tsx"], ...withBrowser(browserChecked) }))).toEqual({ kind: "merge", why: "confident" });
  });
  test("it says what wasn't checked when the browser could not run", () => {
    const d = decide(facts({ files: ["app/page.tsx"], ...withBrowser(browserNotChecked) }));
    expect(d.kind).toBe("handover");
    expect(JSON.stringify(d)).toContain("no browser could start");
  });
  test("non-UI changes don't need a browser check", () => {
    expect(decide(facts({ files: ["src/x.ts"], ...withBrowser(null) })).kind).toBe("merge");
  });
});
