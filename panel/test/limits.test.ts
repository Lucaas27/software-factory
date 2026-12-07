import { expect, test } from "bun:test";
import type { Heartbeat } from "@factory/orchestrator/control";
import { latestLimits, level } from "@/lib/limits";

const beat = (name: string, limits: Heartbeat["limits"]): Heartbeat => ({ name, placement: "machine", at: "2026-12-07T20:00:00Z", inFlight: 0, maxInFlight: 1, load: null, version: "x", limits });
const plan = (at: string, used: number) => ({ at, source: "usage endpoint", fiveHour: { usedPct: used, resetsAt: null }, weekly: null });

test("each plan shows the freshest reading from any machine", () => {
  const views = latestLimits([
    beat("mac", { claude: plan("2026-12-07T19:58:00Z", 40), codex: null }),
    beat("vps", { claude: plan("2026-12-07T19:59:00Z", 45), codex: plan("2026-12-07T18:00:00Z", 5) }),
    beat("old", undefined),
  ]);
  expect(views.claude).toEqual({ machine: "vps", limits: plan("2026-12-07T19:59:00Z", 45) });
  expect(views.codex!.machine).toBe("vps");
  expect(latestLimits([beat("old", null)])).toEqual({ claude: null, codex: null });
});

test("levels name how full a window is", () => {
  expect([level(10), level(85), level(100)]).toEqual(["ok", "high", "full"]);
});
