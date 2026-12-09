import { describe, expect, test } from "bun:test";
import { jobsRunningElsewhere, takesNewJobs } from "@/lib/claimer";

const now = Date.parse("2026-12-09T12:00:00Z");
const beat = (name: string, inFlight: number, ago = 0) => ({ name, inFlight, at: new Date(now - ago).toISOString() }) as never;
const config = (machines: { name: string; claims?: boolean }[], claimer: string | null = null) => ({ claimer, machines: machines.map((m) => ({ claims: true, ...m })) }) as never;

describe("takesNewJobs", () => {
  test("each machine has its own switch, on by default", () => {
    const c = config([{ name: "mac" }, { name: "oracle", claims: false }]);
    expect(takesNewJobs(c, "mac")).toBe(true);
    expect(takesNewJobs(c, "oracle")).toBe(false);
  });

  test("a machine that isn't joined takes nothing", () => {
    expect(takesNewJobs(config([{ name: "mac" }]), "gone")).toBe(false);
  });

  test("a config from before the switches keeps its one chosen machine", () => {
    const c = config([{ name: "mac" }, { name: "oracle" }], "oracle");
    expect(takesNewJobs(c, "oracle")).toBe(true);
    expect(takesNewJobs(c, "mac")).toBe(false);
  });
});

describe("jobsRunningElsewhere", () => {
  test("counts the other machines' jobs against the shared cap", () => {
    expect(jobsRunningElsewhere(["mac", "oracle"], [beat("mac", 1), beat("oracle", 2)], "mac", now)).toBe(2);
  });

  test("ignores this machine, removed machines and machines that went quiet", () => {
    const beats = [beat("mac", 1), beat("oracle", 2, 10 * 60_000), beat("old", 3)];
    expect(jobsRunningElsewhere(["mac", "oracle"], beats, "mac", now)).toBe(0);
  });

  test("a paused machine still runs its jobs, so it still counts", () => {
    expect(jobsRunningElsewhere(["mac", "oracle"], [beat("oracle", 1)], "mac", now)).toBe(1);
  });
});
