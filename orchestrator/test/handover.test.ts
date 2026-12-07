import { expect, test } from "bun:test";
import { handover } from "../src/mcp/server";

const env = { FACTORY_MODEL: "claude-haiku-5-5", FACTORY_STAGE_MODELS: JSON.stringify({ implementing: "claude-opus-5-5" }), FACTORY_RUN_MODEL: "claude-haiku-5-5" };

test("the report tool asks the agent to end its turn only when the next stage runs on another model", () => {
  expect(handover("investigating", env)).toBeNull();
  expect(handover("implementing", env)).toContain("claude-opus-5-5");
  expect(handover("pr", env)).toBeNull();
  expect(handover("implementing", { ...env, FACTORY_RUN_MODEL: "claude-opus-5-5" })).toBeNull();
  expect(handover("implementing", {})).toBeNull();
});
