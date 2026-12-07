import { expect, test } from "bun:test";
import { IssueSource } from "../src/source/issues";

const globals = {
  harness: "claude" as const,
  executor: "local" as const,
  model: "claude-sonnet-5-5",
  models: { claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" },
  stageModels: { implementing: "claude-opus-5-5" },
  codexStageModels: { triage: "gpt-6-luna", implementing: "gpt-6.2-astra" },
};

test("a Claude job takes the Claude per-stage models", () => {
  const p = IssueSource.place([], {}, globals);
  expect(p).toMatchObject({ harness: "claude", model: "claude-sonnet-5-5", stageModels: { implementing: "claude-opus-5-5" } });
});

test("a Codex job takes the Codex model and the Codex per-stage models", () => {
  const p = IssueSource.place(["harness:codex"], {}, globals);
  expect(p).toMatchObject({ harness: "codex", model: "gpt-6.2-sol", stageModels: { triage: "gpt-6-luna", implementing: "gpt-6.2-astra" } });
});

test("a model label means one model for the whole job", () => {
  const p = IssueSource.place(["harness:codex", "model:gpt-6-sol"], {}, globals);
  expect(p).toMatchObject({ model: "gpt-6-sol", stageModels: {} });
});
