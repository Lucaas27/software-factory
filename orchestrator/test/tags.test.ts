import { expect, test } from "bun:test";
import { DEFAULT_EFFORTS } from "@factory/shared";
import { IssueSource } from "../src/source/issues";

const globals = {
  harness: "claude" as const,
  executor: "local" as const,
  model: "claude-sonnet-5-5",
  models: { claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" },
  stageModels: { implementing: "claude-opus-5-5" },
  codexStageModels: { implementing: "gpt-6.1-sol" },
  harnessEfforts: DEFAULT_EFFORTS,
};

test("a job's tags beat the repo and the global choice", () => {
  const placed = IssueSource.place(["harness:codex", "runs-on:box", "model:gpt-6-luna"], { executor: "local" }, globals);
  expect(placed).toMatchObject({ harness: "codex", executor: "box", model: "gpt-6-luna", stageModels: {} });
});

test("the repo's place is the default when no tag names one", () => {
  expect(IssueSource.place([], { executor: "box" }, globals).executor).toBe("box");
  expect(IssueSource.place([], {}, globals)).toMatchObject({ harness: "claude", executor: "local", model: "claude-sonnet-5-5" });
});

test("a model tag for the other harness is ignored, so the job keeps its own model", () => {
  const placed = IssueSource.place(["harness:codex", "model:claude-opus-5-5"], {}, globals);
  expect(placed.model).toBe("gpt-6.2-sol");
  expect(placed.stageModels).toEqual({ implementing: "gpt-6.1-sol" });
});

test("an unknown place is ignored, the repo's place applies", () => {
  expect(IssueSource.place(["runs-on:moon"], { executor: "box" }, globals).executor).toBe("box");
});
