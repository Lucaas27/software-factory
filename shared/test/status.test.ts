import { expect, test } from "bun:test";
import { parseStatus, renderStatus, statusSchema } from "../src/status";

const base = statusSchema.parse({
  version: 1,
  attempt: 1,
  branch: "feat/1-x",
  harness: "claude",
  model: "claude-opus-5-5",
  executor: "box",
  orchestrator: "mac",
  timeline: [{ stage: "triage", at: "2026-12-07T14:00:00Z", summary: "Reading the issue" }],
  updatedAt: "2026-12-07T14:00:00Z",
});

test("round trips through a comment body", () => {
  const body = renderStatus(base);
  expect(body).toContain("Stage: **triage**");
  expect(parseStatus(body)).toEqual(base);
});

test("an edited or foreign comment reads as no status", () => {
  expect(parseStatus("hello")).toBeNull();
  expect(parseStatus("<!-- software-factory:status\n{broken\n-->")).toBeNull();
});

test("a huge timeline is trimmed to fit", () => {
  const timeline = Array.from({ length: 5000 }, (_, i) => ({ stage: "implementing" as const, at: `t${i}`, summary: "x".repeat(100) }));
  const body = renderStatus({ ...base, timeline });
  expect(body.length).toBeLessThanOrEqual(65_536);
  expect(parseStatus(body)!.timeline.at(-1)!.at).toBe("t4999");
});
