import { expect, test } from "bun:test";
import { statusSchema } from "@factory/shared";
import { cardModel } from "../lib/job-model";

const status = (patch: Record<string, unknown> = {}) =>
  statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "claude-sonnet-5-5", executor: "local", orchestrator: "o", updatedAt: "", ...patch });

test("a card shows the model of the stage it is in, else the last agent stage's model", () => {
  const s = status({
    stageModels: { implementing: "claude-opus-5-5" },
    timeline: [
      { stage: "triage", at: "2026-12-09T10:00:00Z", summary: "" },
      { stage: "implementing", at: "2026-12-09T10:05:00Z", summary: "" },
      { stage: "pr", at: "2026-12-09T10:20:00Z", summary: "" },
    ],
  });
  expect(cardModel({ stage: "implementing", status: s })).toBe("claude-opus-5-5");
  expect(cardModel({ stage: "pr", status: s })).toBe("claude-opus-5-5");
  expect(cardModel({ stage: "triage", status: s })).toBe("claude-sonnet-5-5");
  expect(cardModel({ stage: "queued", status: null })).toBeNull();
  expect(cardModel({ stage: "queued", status: status({ timeline: [] }) })).toBe("claude-sonnet-5-5");
});
