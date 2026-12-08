import type { Heartbeat } from "@factory/orchestrator/control";

type Joined = { name: string; placement: "machine" | "host"; joinedAt: number; paused?: boolean };

/**
 * One row per machine joined in Settings (the newest join per name), with its last heartbeat.
 * Heartbeats of removed machines are left out: their last one stays in the cache for a while.
 */
export function machineRows(machines: readonly Joined[], beats: readonly Heartbeat[]) {
  const byName = new Map<string, Joined>();
  for (const m of machines) if ((byName.get(m.name)?.joinedAt ?? -1) < m.joinedAt) byName.set(m.name, m);
  return [...byName.values()]
    .map((machine) => ({ machine, beat: beats.find((b) => b.name === machine.name) ?? null }))
    .sort((a, b) => (b.beat?.at ?? "").localeCompare(a.beat?.at ?? "") || a.machine.name.localeCompare(b.machine.name));
}
