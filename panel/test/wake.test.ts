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

test("Update now records when it was asked and wakes the orchestrators", async () => {
  const { requestUpdate, updateRequestedAt } = await import("../lib/wake");
  const before = await currentWake();
  await requestUpdate(Date.now() + 5);
  expect(await updateRequestedAt()).toBeGreaterThan(0);
  expect(await currentWake()).toBeGreaterThan(before);
});

test("Refresh now moves the usage time and wakes the machines", async () => {
  const { requestUsageRefresh, usageRequestedAt, currentWake } = await import("../lib/wake");
  const before = await currentWake();
  await requestUsageRefresh(Date.now() + 10);
  expect(await usageRequestedAt()).toBeGreaterThan(0);
  expect(await currentWake()).toBeGreaterThan(before);
});
