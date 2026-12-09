import { expect, test } from "bun:test";
import { currentLease, heartbeats, lastClaudeReading, recordBeat, releaseLease, takeLease } from "../lib/runtime-control";

const beat = (name: string, at: string) => ({ name, placement: "machine" as const, at, inFlight: 0, maxInFlight: 1, load: null, version: "build abc" });

test("heartbeats are kept per machine and read back for the joined ones, newest first", async () => {
  await recordBeat(beat("rc-laptop", "2026-12-07T12:00:00Z"));
  await recordBeat(beat("rc-vps", "2026-12-07T12:01:00Z"));
  await recordBeat(beat("rc-laptop", "2026-12-07T12:02:00Z"));
  expect((await heartbeats(["rc-vps", "rc-laptop", "rc-gone"])).map((b) => [b.name, b.at])).toEqual([
    ["rc-laptop", "2026-12-07T12:02:00Z"],
    ["rc-vps", "2026-12-07T12:01:00Z"],
  ]);
});

test("the last good Claude reading outlives a later beat that has none", async () => {
  const claude = { at: "2026-12-07T10:00:00Z", source: "usage endpoint", fiveHour: null, weekly: null };
  await recordBeat({ ...beat("rc-reader", "2026-12-07T10:00:30Z"), limits: { claude, codex: null } });
  await recordBeat({ ...beat("rc-reader", "2026-12-07T10:05:00Z"), limits: { claude: null, codex: null, claudeNote: "rate limited" } });
  expect(await lastClaudeReading()).toEqual({ at: "2026-12-07T10:00:00Z", machine: "rc-reader" });
});

test("only one machine holds the lease until it runs out", async () => {
  const now = Date.now() + 365 * 24 * 3600_000; // clear of leases from other tests
  expect((await takeLease("rc-a", now))?.holder).toBe("rc-a");
  expect(await takeLease("rc-b", now + 1000)).toBeNull();
  expect((await takeLease("rc-a", now + 1000))?.holder).toBe("rc-a");
  expect((await takeLease("rc-b", now + 4 * 60_000))?.holder).toBe("rc-b");
  expect((await currentLease())?.holder).toBe("rc-b");
});

test("a job's live output keeps the newest lines of each attempt", async () => {
  const { activity, appendActivity } = await import("../lib/runtime-control");
  const line = (n: number) => ({ at: "2026-12-07T12:00:00Z", text: `line ${n}`, tool: null, nested: false });
  await appendActivity("Lucaas27/app#1", 1, Array.from({ length: 100 }, (_, i) => line(i)));
  for (let k = 1; k < 4; k++) await appendActivity("Lucaas27/app#1", 1, Array.from({ length: 100 }, (_, i) => line(k * 100 + i)));
  const kept = await activity("Lucaas27/app#1", 1);
  expect(kept).toHaveLength(300);
  expect(kept[0]!.text).toBe("line 100");
  expect(await activity("Lucaas27/app#1", 2)).toEqual([]);
});

test("releasing the lease lets another machine take it at once, but only for its holder", async () => {
  const now = Date.now() + 400 * 24 * 3600_000;
  expect((await takeLease("rl-a", now))?.holder).toBe("rl-a");
  await releaseLease("rl-b");
  expect((await currentLease())?.holder).toBe("rl-a");
  await releaseLease("rl-a");
  expect(await currentLease()).toBeNull();
  expect((await takeLease("rl-b", now + 1000))?.holder).toBe("rl-b");
});
