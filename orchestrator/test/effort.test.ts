import { expect, test } from "bun:test";
import { DEFAULT_EFFORTS, launchEffort, overridesOf } from "@factory/shared";
import { claudeArgs, effortArgs, parseClaudeLine } from "../src/agents/claude";
import { codexArgs } from "../src/agents/codex";
import { settingsSchema } from "../src/control";
import { pmArgs } from "../src/pm-runner";
import { handover } from "../src/mcp/server";
import { IssueSource } from "../src/source/issues";

const globals = { harness: "claude" as const, executor: "local" as const, model: "claude-sonnet-5-5", models: { claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" }, stageModels: {}, harnessEfforts: DEFAULT_EFFORTS };

test("Claude runs get --effort, except on a model without one or when none is set", () => {
  const args = claudeArgs({ model: "claude-sonnet-5-5", effort: "low", prompt: "p", mcpConfig: "/m.json" });
  expect(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2)).toEqual(["--effort", "low"]);
  expect(claudeArgs({ model: "claude-sonnet-5-5", prompt: "p", mcpConfig: "/m.json" })).not.toContain("--effort");
  expect(effortArgs("claude-haiku-5-5", "high")).toEqual([]);
  expect(pmArgs("p", "claude-sonnet-5-5", null, "low")).toContain("--effort");
});

test("Codex runs get model_reasoning_effort", () => {
  const args = codexArgs({ model: "gpt-6.2-sol", effort: "medium", prompt: "p", mcpServer: { command: ["bun", "s.ts"], env: {} } });
  expect(args).toContain('model_reasoning_effort="medium"');
  expect(codexArgs({ model: "m", prompt: "p", mcpServer: { command: ["bun", "s.ts"], env: {} } }).join(" ")).not.toContain("model_reasoning_effort");
});

test("settings fill every stage with a valid level, whatever an older or bad value says", () => {
  expect(settingsSchema.parse({}).efforts).toEqual(DEFAULT_EFFORTS);
  const s = settingsSchema.parse({ efforts: { claude: { triage: "max", implementing: "bogus" }, codex: { triage: "max", verifying: "xhigh" } } });
  expect(s.efforts.claude).toEqual({ ...DEFAULT_EFFORTS.claude, triage: "max" });
  expect(s.efforts.codex).toEqual({ ...DEFAULT_EFFORTS.codex, verifying: "xhigh" });
  expect(settingsSchema.parse({ efforts: "nonsense" }).efforts).toEqual(DEFAULT_EFFORTS);
});

test("a job's effort: label beats Settings; levels the harness lacks are dropped", () => {
  expect(IssueSource.place([], {}, globals).efforts).toEqual(DEFAULT_EFFORTS.claude);
  expect(IssueSource.place(["effort:low"], {}, globals).efforts?.implementing).toBe("low");
  const codex = IssueSource.place(["harness:codex", "effort:max"], {}, { ...globals });
  expect(codex.efforts).toEqual(DEFAULT_EFFORTS.codex);
  expect(overridesOf(["effort:high"]).effort).toBe("high");
});

test("a per-repo efforts value stored by an earlier version is ignored, not an error", () => {
  const s = settingsSchema.parse({ repos: { "a/b": { enabled: true, merge: "off", efforts: { implementing: "xhigh" } } } });
  expect(s.repos["a/b"]).toEqual({ enabled: true, merge: "off", requireBugbot: false, intake: "labelled" });
});

test("a run that starts outside a working stage uses the effort of the stage it is about to enter", () => {
  const status = { efforts: { triage: "low", implementing: "high", verifying: "medium" } };
  expect(launchEffort(status, "queued")).toBe("low");
  expect(launchEffort(status, "waiting")).toBe("low");
  expect(launchEffort(status, "pr")).toBe("high");
  expect(launchEffort(status, "verifying")).toBe("medium");
  expect(launchEffort({ efforts: {} }, "queued")).toBeUndefined();
});

test("the report tool ends the turn when the next stage needs another effort, not for an old job without efforts", () => {
  const env = { FACTORY_MODEL: "m", FACTORY_RUN_MODEL: "m", FACTORY_EFFORTS: JSON.stringify({ triage: "low", implementing: "high" }), FACTORY_RUN_EFFORT: "low" };
  expect(handover("investigating", env)).toBeNull();
  expect(handover("implementing", env)).toContain("high effort");
  expect(handover("implementing", { ...env, FACTORY_RUN_EFFORT: "high" })).toBeNull();
  expect(handover("implementing", { FACTORY_MODEL: "m", FACTORY_RUN_MODEL: "m" })).toBeNull();
});

test("the session event carries the effort the run started with", () => {
  const line = JSON.stringify({ type: "system", subtype: "init", session_id: "s", model: "m" });
  expect(parseClaudeLine(line, { effort: "low" })[0]).toMatchObject({ kind: "session", effort: "low" });
  expect(parseClaudeLine(line)[0]).not.toHaveProperty("effort");
});
