import { getCache } from "@vercel/functions";
import { CLEARABLE, type Cleared, type Clearable } from "./board-clear";
import { runtimeKv, usingSupabase } from "./store";
import { activityLineSchema, heartbeatSchema, leaseFor, leaseSchema, type ActivityLine, type Heartbeat, type Lease } from "@factory/orchestrator/control";

// Heartbeats and the claim lease change every minute or so and only matter while machines run.
// With Supabase configured they are rows with an expiry in the same table as the config, so every
// serverless instance and region sees one lease. Without it they fall back to the Runtime Cache
// (in memory off Vercel). Losing them only means a machine shows offline until its next beat.

const vercelCache = () => getCache({ namespace: "software-factory" });
/** Short-lived shared values: Supabase rows with an expiry when configured, else the Runtime Cache. */
export const cache = () =>
  usingSupabase()
    ? { get: (k: string) => runtimeKv.get(k), set: (k: string, v: unknown, o: { ttl: number }) => runtimeKv.set(k, v, o.ttl), delete: (k: string) => runtimeKv.delete(k) }
    : vercelCache();
const BEAT_TTL_S = 30 * 24 * 3600;
const beatKey = (name: string) => `beat:${name}`;

export async function recordBeat(hb: Heartbeat): Promise<void> {
  await cache().set(beatKey(hb.name), hb, { ttl: BEAT_TTL_S });
  // A machine that can't read Claude's plan right now sends no reading; keep the last good one for the Spend page.
  if (hb.limits?.claude) await cache().set(CLAUDE_READING_KEY, { at: hb.limits.claude.at, machine: hb.name }, { ttl: BEAT_TTL_S });
}

const CLAUDE_READING_KEY = "limits:claude:last";

/** When a machine last had a good reading of Claude's plan usage, even if no heartbeat carries one now. */
export async function lastClaudeReading(): Promise<{ at: string; machine: string } | null> {
  const v = await cache().get(CLAUDE_READING_KEY).catch(() => null);
  const parsed = v && typeof v === "object" ? (v as { at?: unknown; machine?: unknown }) : null;
  return parsed && typeof parsed.at === "string" && typeof parsed.machine === "string" && !Number.isNaN(Date.parse(parsed.at)) ? { at: parsed.at, machine: parsed.machine } : null;
}

/** The last heartbeat of each named machine that has one, newest first. */
export async function heartbeats(names: string[]): Promise<Heartbeat[]> {
  const values = await Promise.all([...new Set(names)].map((n) => cache().get(beatKey(n)).catch(() => null)));
  return values
    .map((v) => heartbeatSchema.safeParse(v))
    .flatMap((p) => (p.success ? [p.data] : []))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export async function currentLease(): Promise<Lease | null> {
  const parsed = leaseSchema.safeParse(await cache().get("lease").catch(() => null));
  return parsed.success ? parsed.data : null;
}

/** Takes or renews the claim lease for `holder`. Reads back after writing, so only one writer wins a race. */
export async function takeLease(holder: string, now = Date.now()): Promise<Lease | null> {
  const next = leaseFor(await currentLease(), holder, now);
  if (!next) return null;
  await cache().set("lease", next, { ttl: 3600 });
  const after = await currentLease();
  return after?.holder === holder ? after : null;
}

/** Gives up the claim lease if `holder` has it, so another machine can take over at once (used when a machine is paused). */
export async function releaseLease(holder: string): Promise<void> {
  if ((await currentLease())?.holder === holder) await cache().delete("lease");
}

// What each job's agent is doing, for the job page's live view. The owning machine appends; the
// last ACTIVITY_KEEP lines of an attempt are kept for a week.
const ACTIVITY_KEEP = 300;
const activityKey = (job: string, attempt: number) => `activity:${job}:a${attempt}`;

export async function appendActivity(job: string, attempt: number, lines: ActivityLine[]): Promise<void> {
  const next = [...(await activity(job, attempt)), ...lines].slice(-ACTIVITY_KEEP);
  await cache().set(activityKey(job, attempt), next, { ttl: 7 * 24 * 3600 });
}

export async function activity(job: string, attempt: number): Promise<ActivityLine[]> {
  const parsed = activityLineSchema.array().safeParse(await cache().get(activityKey(job, attempt)).catch(() => null));
  return parsed.success ? parsed.data : [];
}

// "Clear" on the board's Done and Failed columns only hides jobs in the panel: nothing on GitHub
// changes and spend history is untouched. The mark is the time of the clear, kept for as long as
// the board looks back (30 days), after which every hidden job has left the window anyway.
const CLEARED_KEY = "board-cleared";
const CLEARED_TTL_S = 31 * 24 * 3600;

export async function boardCleared(): Promise<Cleared> {
  const raw = await cache().get(CLEARED_KEY).catch(() => null);
  const out: Cleared = {};
  if (raw && typeof raw === "object") for (const c of CLEARABLE) if (typeof (raw as Record<string, unknown>)[c] === "string") out[c] = (raw as Record<string, string>)[c];
  return out;
}

export async function clearColumn(column: Clearable, now = new Date()): Promise<void> {
  await cache().set(CLEARED_KEY, { ...(await boardCleared()), [column]: now.toISOString() }, { ttl: CLEARED_TTL_S });
}
