import type { Heartbeat, Lease } from "@factory/orchestrator/control";
import type { JobView } from "./inbox";

// A machine that holds a claim but moves nothing. Two cases, both read from state the panel already has:
//  - a job this machine claimed has sat in the queued stage too long (the agent never started);
//  - the claim-holding machine has a free slot, and a claimable queued job has waited too long
//    (the claim is held, yet nothing is picked up).
// Only an alert: nothing here fails or moves a job. The alert clears by itself once the state clears.

/** A queued job that hasn't moved for this long is stuck. Same default as the orchestrator's stuckAfterMinutes. */
export const STUCK_AFTER_MS = 30 * 60_000;
/** A machine whose heartbeat is older than this is offline, as on the Machines page. */
const ONLINE_MS = 3 * 60_000;

export type Stall = {
  /** Stable per machine and job, for React keys. */
  key: string;
  machine: string;
  job: JobView;
  /** When the job entered its current stage, ISO. */
  since: string;
  /** What is stuck, in words. */
  message: string;
  /** What unblocks it, in words. */
  unblock: string;
};

export type StallInput = {
  beats: readonly Heartbeat[];
  jobs: readonly JobView[];
  lease: Lease | null;
  /** Machines that take new jobs (their claim switch is on, not paused). When set, replaces the lease holder as the claimers. */
  claimers?: readonly string[];
  /** The total jobs-at-once cap shared by every machine. When set, a claimer has room while the fleet is under it. */
  cap?: number;
  queuePaused: boolean;
  pausedRepos: readonly string[];
  now: number;
  stuckAfterMs?: number;
};

const stageSince = (j: JobView) => j.status?.timeline.at(-1)?.at ?? j.updatedAt;

/** Whole minutes or hours, for a wait in words. */
export function waited(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 120) return `${min} min`;
  return `${Math.round(min / 60)} hours`;
}

/** Jobs the online machines run right now, counted against the shared cap. */
const online_running = (beats: readonly Heartbeat[], now: number) => beats.filter((b) => now - Date.parse(b.at) < ONLINE_MS).reduce((n, b) => n + b.inFlight, 0);

/** The machines that hold a claim without moving anything, one banner line each. */
export function stalls(input: StallInput): Stall[] {
  const stuckAfter = input.stuckAfterMs ?? STUCK_AFTER_MS;
  const holder = input.lease && Date.parse(input.lease.until) > input.now ? input.lease.holder : null;
  const held = (j: JobView) => input.queuePaused || input.pausedRepos.includes(j.repo);
  const waitingLong = (j: JobView) => {
    const since = Date.parse(stageSince(j));
    return !Number.isNaN(since) && input.now - since > stuckAfter;
  };
  const queued = input.jobs.filter((j) => j.state === "open" && j.stage === "queued" && !(j.blockedBy?.length) && !held(j));
  const out: Stall[] = [];

  for (const beat of input.beats) {
    const online = input.now - Date.parse(beat.at) < ONLINE_MS;
    if (!online || beat.paused) continue;

    // A job this machine claimed that never got past queued.
    const claimed = queued.find((j) => j.status?.orchestrator === beat.name && waitingLong(j));
    if (claimed) {
      const since = stageSince(claimed);
      out.push({
        key: `${beat.name}:${claimed.key}`,
        machine: beat.name,
        job: claimed,
        since,
        message: `${beat.name} claimed #${claimed.number} in ${claimed.repo}, and it has been queued for ${waited(input.now - Date.parse(since))}.`,
        unblock: "Open the job and stop it or retry it. This clears once the job moves on or leaves the queue.",
      });
      continue;
    }

    // A claimer has a free slot, yet a claimable job has waited too long unclaimed.
    const claimer = input.claimers ? input.claimers.includes(beat.name) : holder === beat.name;
    const fleetBusy = online_running(input.beats, input.now);
    const room = input.cap !== undefined ? fleetBusy < input.cap : beat.inFlight < beat.maxInFlight;
    if (claimer && room) {
      const unclaimed = queued.filter((j) => !j.status?.orchestrator && waitingLong(j)).sort((a, b) => stageSince(a).localeCompare(stageSince(b)))[0];
      if (unclaimed) {
        const since = stageSince(unclaimed);
        out.push({
          key: `${beat.name}:${unclaimed.key}`,
          machine: beat.name,
          job: unclaimed,
          since,
          message: `${beat.name} holds the claim, but #${unclaimed.number} in ${unclaimed.repo} has been queued for ${waited(input.now - Date.parse(since))} and nothing is picked up.`,
          unblock: `Check that ${beat.name} is online and not paused, and read its orchestrator log for claim errors. This clears once work is picked up.`,
        });
      }
    }
  }
  return out;
}
