import type { Heartbeat } from "@factory/orchestrator/control";
import type { PanelConfig } from "@/lib/config";

/** A machine counts as online for claiming if its last heartbeat is this recent. Matches the Machines page. */
export const CLAIMER_ONLINE_MS = 3 * 60_000;

/**
 * The claimer the orchestrators should follow: the chosen machine, only while it is joined, not
 * paused and online. Otherwise null, and the claim lease goes to whichever machine is free.
 */
export function effectiveClaimer(c: Pick<PanelConfig, "claimer" | "machines">, beats: readonly Heartbeat[], now: number): string | null {
  const name = c.claimer;
  if (!name) return null;
  const joins = c.machines.filter((m) => m.name === name);
  if (joins.length === 0 || joins.some((m) => m.paused)) return null;
  const beat = beats.find((b) => b.name === name);
  if (!beat || beat.paused || now - Date.parse(beat.at) >= CLAIMER_ONLINE_MS) return null;
  return name;
}
