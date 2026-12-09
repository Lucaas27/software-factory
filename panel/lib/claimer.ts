import type { Heartbeat } from "@factory/orchestrator/control";
import type { PanelConfig } from "@/lib/config";

/** A machine counts as online while its last heartbeat is this recent. Matches the Machines page. */
export const CLAIMER_ONLINE_MS = 3 * 60_000;

/**
 * Whether a machine takes new jobs from the queue. Each machine has its own switch. A config
 * saved before the switches still has one chosen machine: then only that one takes new jobs.
 */
export function takesNewJobs(c: Pick<PanelConfig, "claimer" | "machines">, name: string): boolean {
  const mine = c.machines.filter((m) => m.name === name);
  if (mine.length === 0) return false;
  const legacy = c.claimer === null || c.claimer === undefined ? true : c.claimer === name;
  return legacy && mine.some((m) => m.claims);
}

/**
 * Jobs the other joined machines run right now, counted against the one cap shared by all of them.
 * A machine that has gone quiet (offline) or was removed holds no slot. A paused machine still
 * runs its jobs, so it counts.
 */
export function jobsRunningElsewhere(machines: readonly string[], beats: readonly Heartbeat[], me: string, now: number): number {
  return beats
    .filter((b) => b.name !== me && machines.includes(b.name) && now - Date.parse(b.at) < CLAIMER_ONLINE_MS)
    .reduce((sum, b) => sum + b.inFlight, 0);
}
