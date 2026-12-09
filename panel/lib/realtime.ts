import { createHmac } from "node:crypto";
import type { RealtimeInfo } from "@factory/orchestrator/realtime";

// Supabase Realtime broadcasts from the panel: wake-ups for joined orchestrators and live output
// for the job page. Needs SUPABASE_URL, the secret key (to send) and the publishable key (handed to
// listeners). Without them, or when a send fails, everything falls back to polling as before.
// Free plan: 2 million messages and 200 connections a month; one per wake or output batch, plus
// one per listener it reaches, stays far below that.

const env = () => {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publishable =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && secret && publishable ? { url: url.replace(/\/$/, ""), secret, publishable } : null;
};

/** An unguessable topic for `name`: only the panel, which holds the secret key, can work it out. */
const topicOf = (secret: string, name: string) => `sf-${createHmac("sha256", secret).update(`realtime:${name}`).digest("hex").slice(0, 40)}`;

/** Where to listen for `name`'s broadcasts, or null when Realtime isn't set up. */
export function realtimeFor(name: string): RealtimeInfo | null {
  const e = env();
  return e ? { url: e.url, key: e.publishable, topic: topicOf(e.secret, name) } : null;
}

/** Sends one broadcast on `name`'s topic. Best effort: listeners also poll, so a failure only delays them. */
export async function broadcast(name: string, event: string, payload: unknown): Promise<void> {
  const e = env();
  if (!e) return;
  try {
    const res = await fetch(`${e.url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: e.secret, ...(e.secret.startsWith("sb_") ? {} : { authorization: `Bearer ${e.secret}` }), "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: topicOf(e.secret, name), event, payload, private: false }] }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!res.ok) console.error(`realtime broadcast failed: ${res.status}`);
  } catch (err) {
    console.error("realtime broadcast failed:", err instanceof Error ? err.message : err);
  }
}

export const WAKE = "wake";
// Sent whenever GitHub tells the panel something changed on an enabled repo, so open pages re-read the snapshot.
export const JOBS = "jobs";
export const activityChannel = (job: string, attempt: number) => `activity:${job}:a${attempt}`;
