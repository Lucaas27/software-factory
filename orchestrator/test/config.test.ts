import { expect, test } from "bun:test";
import { configSchema } from "../src/config";

test("a minimal config gets the defaults", () => {
  const c = configSchema.parse({ owners: ["Lucaas27"] });
  expect(c.controlRepo).toBeUndefined();
  expect(c.placement).toBe("machine");
  expect(c.defaults.harness).toBe("claude");
  expect(c.box.maxParallel).toBe(4);
  expect(c.defaults.models.claude).toBe("claude-sonnet-5-5");
});

test("owners are required", () => {
  expect(() => configSchema.parse({ owners: [], controlRepo: "a/b" })).toThrow();
});
