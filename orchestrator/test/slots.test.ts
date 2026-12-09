import { expect, test } from "bun:test";
import { QUEUED_STALE_MS, takesSlot } from "../src/loop";

const job = (stage: string, at: string) => ({ status: { pausedUntil: null, timeline: [{ stage, at, summary: "" }] } }) as never;
const now = Date.parse("2026-12-09T19:00:00Z");

test("a job that has just been claimed holds a slot", () => {
  expect(takesSlot(job("queued", new Date(now - 60_000).toISOString()), now)).toBe(true);
});

test("a claimed job that never reported a stage releases its slot after the stale window", () => {
  expect(takesSlot(job("queued", new Date(now - QUEUED_STALE_MS - 1000).toISOString()), now)).toBe(false);
});

test("a running stage holds a slot however old its last update", () => {
  expect(takesSlot(job("implementing", new Date(now - 3 * QUEUED_STALE_MS).toISOString()), now)).toBe(true);
});
