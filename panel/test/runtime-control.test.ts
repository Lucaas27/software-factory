import { expect, test } from "bun:test";
import { currentLease, heartbeats, recordBeat, takeLease } from "../lib/runtime-control";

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

test("only one machine holds the lease until it runs out", async () => {
  const now = Date.now() + 365 * 24 * 3600_000; // clear of leases from other tests
  expect((await takeLease("rc-a", now))?.holder).toBe("rc-a");
  expect(await takeLease("rc-b", now + 1000)).toBeNull();
  expect((await takeLease("rc-a", now + 1000))?.holder).toBe("rc-a");
  expect((await takeLease("rc-b", now + 4 * 60_000))?.holder).toBe("rc-b");
  expect((await currentLease())?.holder).toBe("rc-b");
});
