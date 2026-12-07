import { expect, test } from "bun:test";
import { machineRows } from "../lib/machines";

const beat = (name: string, at: string) => ({ name, placement: "machine" as const, at, inFlight: 0, maxInFlight: 2, load: 0.5, version: "build abc" });

test("only joined machines are listed, with their heartbeat, newest first", () => {
  const rows = machineRows(
    [
      { name: "mac", placement: "machine", joinedAt: 1 },
      { name: "mac", placement: "host", joinedAt: 2 },
      { name: "vps", placement: "host", joinedAt: 3 },
      { name: "new", placement: "machine", joinedAt: 4 },
    ],
    [beat("vps", "2026-12-07T17:00:00Z"), beat("mac", "2026-12-07T17:05:00Z"), beat("removed-laptop", "2026-12-07T17:10:00Z")],
  );
  expect(rows.map((r) => [r.machine.name, r.machine.placement, r.beat?.at ?? null])).toEqual([
    ["mac", "host", "2026-12-07T17:05:00Z"],
    ["vps", "host", "2026-12-07T17:00:00Z"],
    ["new", "machine", null],
  ]);
});
