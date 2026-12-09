import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { activityLineSchema, heartbeatSchema } from "@factory/orchestrator/control";
import { config } from "@/lib/config";
import { effectiveClaimer } from "@/lib/claimer";
import { freshSettings } from "@/lib/github";
import { hashToken } from "@/lib/join";
import { activityChannel, broadcast } from "@/lib/realtime";
import { appendActivity, heartbeats, recordBeat, takeLease } from "@/lib/runtime-control";
import { recordSpendHistory } from "@/lib/spend-data";

// A joined orchestrator reads its settings here and reports its heartbeat and claim lease.

const noStore = { headers: { "cache-control": "no-store" } };
const removed = () => NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });

/** The machine this request's key belongs to, or null when the key was removed. `fresh` reads past the config cache, for pauses. */
async function caller(request: NextRequest, fresh = false) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!key) return null;
  return (await config({ fresh })).machines.find((m) => m.hash === hashToken(key)) ?? null;
}

export async function GET(request: NextRequest) {
  const c = await config({ fresh: true });
  const s = c.settings ?? (await freshSettings());
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const me = key ? c.machines.find((m) => m.hash === hashToken(key)) : undefined;
  if (!me) return removed();
  // A name can be joined more than once; it is paused when any of its joins is.
  const paused = c.machines.some((m) => m.name === me.name && m.paused);
  const claimer = effectiveClaimer(c, await heartbeats(c.machines.map((m) => m.name)), Date.now());
  return NextResponse.json({ settings: s, machines: [...new Set(c.machines.map((m) => m.name))], paused, claimer }, noStore);
}

const postSchema = z.union([
  z.object({ beat: heartbeatSchema }),
  z.object({ lease: z.string().min(1).max(200) }),
  z.object({ activity: z.object({ job: z.string().regex(/^[\w.-]+\/[\w.-]+#\d+$/), attempt: z.number().int().min(1), lines: activityLineSchema.array().max(100) }) }),
]);

export async function POST(request: NextRequest) {
  const me = await caller(request);
  if (!me) return removed();
  const body = postSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "expected { beat }, { lease }, { activity } or { spend }" }, { status: 400 });
  if ("activity" in body.data) {
    const { job, attempt, lines } = body.data.activity;
    await appendActivity(job, attempt, lines);
    // One message per batch the machine sends, not per line; an open job page shows it at once.
    await broadcast(activityChannel(job, attempt), "lines", { lines });
    return NextResponse.json({ ok: true }, noStore);
  }
  if ("beat" in body.data) {
    await recordBeat(body.data.beat);
    return NextResponse.json({ ok: true }, noStore);
  }
  if ("spend" in body.data) {
    // Saved to the spend history on the orchestrator's schedule; `saved` is false without Supabase.
    return NextResponse.json({ ok: true, saved: await recordSpendHistory() }, noStore);
  }
  // A paused machine never holds the lease, even if its tick began before the pause: the check reads fresh config.
  const holder = body.data.lease;
  const fresh = await config({ fresh: true });
  if (fresh.machines.some((m) => m.name === holder && m.paused)) return NextResponse.json({ won: false, until: null }, noStore);
  // The owner chose another machine to claim, and it is online: this one may not take the lease.
  const chosen = effectiveClaimer(fresh, await heartbeats(fresh.machines.map((m) => m.name)), Date.now());
  if (chosen && chosen !== holder) return NextResponse.json({ won: false, until: null }, noStore);
  const lease = await takeLease(holder);
  return NextResponse.json({ won: Boolean(lease), until: lease?.until ?? null }, noStore);
}
