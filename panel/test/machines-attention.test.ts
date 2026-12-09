import { expect, test } from "bun:test";
import { attentionReason } from "../lib/machines";
import type { Heartbeat } from "@factory/orchestrator/control";

const now = Date.parse("2026-12-09T12:00:00Z");
const beat = (over: Partial<Heartbeat>): Heartbeat => ({
  name: "vps", placement: "host", at: new Date(now).toISOString(), inFlight: 0, maxInFlight: 4, load: 0.5, version: "build x", ...over,
});

test("a machine with every reading is never flagged", () => {
  expect(attentionReason(beat({ nullSince: null, nullFields: [] }), now)).toBeNull();
});

test("a reading missing for less than 30 minutes is not flagged yet", () => {
  expect(attentionReason(beat({ nullSince: new Date(now - 10 * 60_000).toISOString(), nullFields: ["Claude plan reading"] }), now)).toBeNull();
});

test("a reading missing for longer than 30 minutes says what and for how long", () => {
  expect(attentionReason(beat({ nullSince: new Date(now - 45 * 60_000).toISOString(), nullFields: ["load average", "Claude plan reading"] }), now)).toBe(
    "load average and Claude plan reading missing for 45 min",
  );
  expect(attentionReason(beat({ nullSince: new Date(now - 3 * 3_600_000).toISOString(), nullFields: ["Claude plan reading"] }), now)).toBe(
    "Claude plan reading missing for 3 hours",
  );
});

test("an old heartbeat from a machine that predates the fields is not flagged", () => {
  expect(attentionReason(beat({}), now)).toBeNull();
  expect(attentionReason(null, now)).toBeNull();
});
