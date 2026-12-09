import { expect, test } from "bun:test";
import { stalls, STUCK_AFTER_MS } from "../lib/stalled";
import type { JobView } from "../lib/inbox";
import type { Heartbeat } from "@factory/orchestrator/control";

const now = Date.parse("2026-12-09T20:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const beat = (over: Partial<Heartbeat>): Heartbeat => ({ name: "mac", placement: "machine", at: ago(0), inFlight: 0, maxInFlight: 1, load: 0.5, version: "build x", ...over });
const job = (over: Partial<JobView> & { orchestrator?: string; queuedMs?: number }): JobView => {
  const { orchestrator, queuedMs = 0, ...rest } = over;
  return {
    key: "sidequest-app#93", repo: "lucaas27/sidequest-app", number: 93, title: "t", url: "u", state: "open", stage: "queued", labels: [], updatedAt: ago(queuedMs), spendUsd: 0, answered: false,
    status: orchestrator ? ({ orchestrator, timeline: [{ stage: "queued", at: ago(queuedMs), summary: "" }] } as unknown as JobView["status"]) : null,
    ...rest,
  };
};
const base = { lease: null, queuePaused: false, pausedRepos: [], now };

test("a job claimed by a machine and queued past the limit raises one stall", () => {
  const out = stalls({ ...base, beats: [beat({ name: "mac", maxInFlight: 1, inFlight: 1 })], jobs: [job({ orchestrator: "mac", queuedMs: STUCK_AFTER_MS + 60_000 })] });
  expect(out).toHaveLength(1);
  expect(out[0]!.machine).toBe("mac");
  expect(out[0]!.job.number).toBe(93);
  expect(out[0]!.message).toContain("#93 in lucaas27/sidequest-app");
});

test("a recently queued claimed job is not stuck yet", () => {
  expect(stalls({ ...base, beats: [beat({ name: "mac" })], jobs: [job({ orchestrator: "mac", queuedMs: 5 * 60_000 })] })).toEqual([]);
});

test("an offline or paused machine raises nothing", () => {
  const jobs = [job({ orchestrator: "mac", queuedMs: STUCK_AFTER_MS * 2 })];
  expect(stalls({ ...base, beats: [beat({ name: "mac", at: ago(10 * 60_000) })], jobs })).toEqual([]);
  expect(stalls({ ...base, beats: [beat({ name: "mac", paused: true })], jobs })).toEqual([]);
});

test("a paused queue or paused repo is not a stall: the wait is by design", () => {
  const jobs = [job({ orchestrator: "mac", queuedMs: STUCK_AFTER_MS * 2 })];
  expect(stalls({ ...base, queuePaused: true, beats: [beat({ name: "mac" })], jobs })).toEqual([]);
  expect(stalls({ ...base, pausedRepos: ["lucaas27/sidequest-app"], beats: [beat({ name: "mac" })], jobs })).toEqual([]);
});

test("a blocked job is not stuck, it waits for its dependencies", () => {
  const jobs = [job({ orchestrator: "mac", queuedMs: STUCK_AFTER_MS * 2, blockedBy: ["#12"] })];
  expect(stalls({ ...base, beats: [beat({ name: "mac" })], jobs })).toEqual([]);
});

test("the claim holder with a free slot and a claimable job waiting too long raises a stall", () => {
  const lease = { holder: "mac", until: ago(-60_000) };
  const out = stalls({ ...base, lease, beats: [beat({ name: "mac", inFlight: 0, maxInFlight: 1 })], jobs: [job({ queuedMs: STUCK_AFTER_MS + 1 })] });
  expect(out).toHaveLength(1);
  expect(out[0]!.message).toContain("holds the claim");
});

test("the claim holder with every slot full is busy, not stalled", () => {
  const lease = { holder: "mac", until: ago(-60_000) };
  expect(stalls({ ...base, lease, beats: [beat({ name: "mac", inFlight: 1, maxInFlight: 1 })], jobs: [job({ queuedMs: STUCK_AFTER_MS * 2 })] })).toEqual([]);
});

test("an expired lease names no holder", () => {
  const lease = { holder: "mac", until: ago(60_000) };
  expect(stalls({ ...base, lease, beats: [beat({ name: "mac" })], jobs: [job({ queuedMs: STUCK_AFTER_MS * 2 })] })).toEqual([]);
});

test("the stall clears once the job moves on", () => {
  const jobs = [job({ orchestrator: "mac", queuedMs: STUCK_AFTER_MS * 2, stage: "implementing" })];
  expect(stalls({ ...base, beats: [beat({ name: "mac" })], jobs })).toEqual([]);
});
