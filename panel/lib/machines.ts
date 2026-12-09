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

/** How long a machine may go without a reading it should have before the panel asks for a look. */
export const NULL_ATTENTION_MS = 30 * 60_000;

/** Why a machine needs attention, in words: a reading missing for too long. Null when it doesn't. */
export function attentionReason(b: Heartbeat | null, now: number): string | null {
  if (!b?.nullSince || !b.nullFields?.length) return null;
  const since = Date.parse(b.nullSince);
  if (Number.isNaN(since) || now - since < NULL_ATTENTION_MS) return null;
  const minutes = Math.round((now - since) / 60_000);
  return `${b.nullFields.join(" and ")} missing for ${minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} min`}`;
}
