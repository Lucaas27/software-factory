import { expect, test } from "bun:test";
import { bumpWake, currentWake, waitForWake } from "../lib/wake";

test("a webhook's wake reaches a waiting orchestrator, and an idle wait times out", async () => {
  const start = await currentWake();
  expect(await waitForWake(start, 30, undefined, 10)).toBe(start);
  const waiting = waitForWake(start, 2000, undefined, 10);
  const bumped = await bumpWake();
  expect(bumped).toBeGreaterThan(start);
  expect(await waiting).toBe(bumped);
  expect(await bumpWake(0)).toBe(bumped + 1); // never goes backwards
});
