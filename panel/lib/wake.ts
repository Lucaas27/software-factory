import { getCache } from "@vercel/functions";
import { runtimeKv, usingSupabase } from "./store";

// GitHub's webhooks reach the panel, which can't run jobs, so it passes them on as a wake-up
// number that joined orchestrators long-poll for. With Supabase configured the number (and the
// "Update now" time) are rows in the panel's table, so every instance and region sees them and
// none are dropped; otherwise they live in the Runtime Cache (in memory off Vercel).

const KEY = "wake";
const cache = () =>
  usingSupabase()
    ? { get: (k: string) => runtimeKv.get(k), set: (k: string, v: unknown, o: { ttl: number }) => runtimeKv.set(k, v, o.ttl) }
    : getCache({ namespace: "software-factory" });

export async function currentWake(): Promise<number> {
  const value = await cache().get(KEY).catch(() => null);
  return typeof value === "number" ? value : 0;
}

export async function bumpWake(now = Date.now()): Promise<number> {
  const next = Math.max(now, (await currentWake()) + 1);
  await cache().set(KEY, next, { ttl: 7 * 24 * 3600 });
  return next;
}

/** Resolves with the wake number once it passes `after`, or with the current one when time runs out. */
// Each check is one Supabase request when the number lives there, so those checks are spaced out more.
export async function waitForWake(after: number, ms: number, signal?: AbortSignal, step = usingSupabase() ? 2000 : 1000): Promise<number> {
  const end = Date.now() + ms;
  for (;;) {
    const seq = await currentWake();
    if (seq > after || Date.now() + step > end || signal?.aborted) return seq;
    await new Promise((r) => setTimeout(r, step));
  }
}

// "Update now" in Machines: orchestrators started before this time update at once, even mid-job.
const UPDATE_KEY = "update";

export async function updateRequestedAt(): Promise<number> {
  const value = await cache().get(UPDATE_KEY).catch(() => null);
  return typeof value === "number" ? value : 0;
}

export async function requestUpdate(now = Date.now()): Promise<void> {
  await cache().set(UPDATE_KEY, now, { ttl: 24 * 3600 });
  await bumpWake(now);
}
