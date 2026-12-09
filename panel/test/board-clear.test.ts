import { expect, test } from "bun:test";
import { withoutCleared } from "../lib/board-clear";

const job = (stage: string, updatedAt: string) => ({ stage, updatedAt }) as never;

test("hides done and failed jobs not updated since the clear", () => {
  const jobs = [job("done", "2026-12-08T10:00:00Z"), job("failed", "2026-12-08T10:00:00Z"), job("pr", "2026-12-01T10:00:00Z")];
  const out = withoutCleared(jobs, { done: "2026-12-09T00:00:00Z" });
  expect(out.map((j: { stage: string }) => j.stage)).toEqual(["failed", "pr"]);
});

test("Stopped is clearable too", () => {
  const jobs = [job("stopped", "2026-12-08T10:00:00Z"), job("pr", "2026-12-08T10:00:00Z")];
  expect(withoutCleared(jobs, { stopped: "2026-12-09T00:00:00Z" }).map((j: { stage: string }) => j.stage)).toEqual(["pr"]);
});

test("a job that changed after the clear shows again; other stages never hide", () => {
  const jobs = [job("done", "2026-12-09T01:00:00Z"), job("pr", "2026-12-01T00:00:00Z")];
  expect(withoutCleared(jobs, { done: "2026-12-09T00:00:00Z", failed: "2026-12-09T00:00:00Z" })).toHaveLength(2);
});
