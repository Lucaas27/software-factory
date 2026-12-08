import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { activityLineSchema, heartbeatSchema } from "@factory/orchestrator/control";
import { config } from "@/lib/config";
import { freshSettings } from "@/lib/github";
import { hashToken } from "@/lib/join";
import { appendActivity, recordBeat, takeLease } from "@/lib/runtime-control";

// A joined orchestrator reads its settings here and reports its heartbeat and claim lease.

const noStore = { headers: { "cache-control": "no-store" } };
const removed = () => NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });

async function joined(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  return key ? (await config()).machines.some((m) => m.hash === hashToken(key)) : false;
}

export async function GET(request: NextRequest) {
  if (!(await joined(request))) return removed();
  const [s, c] = await Promise.all([freshSettings(), config({ fresh: true })]);
  return NextResponse.json({ settings: s, machines: [...new Set(c.machines.map((m) => m.name))] }, noStore);
}

const postSchema = z.union([
  z.object({ beat: heartbeatSchema }),
  z.object({ lease: z.string().min(1).max(200) }),
  z.object({ activity: z.object({ job: z.string().regex(/^[\w.-]+\/[\w.-]+#\d+$/), attempt: z.number().int().min(1), lines: activityLineSchema.array().max(100) }) }),
]);

export async function POST(request: NextRequest) {
  if (!(await joined(request))) return removed();
  const body = postSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "expected { beat }, { lease } or { activity }" }, { status: 400 });
  if ("activity" in body.data) {
    const { job, attempt, lines } = body.data.activity;
    await appendActivity(job, attempt, lines);
    return NextResponse.json({ ok: true }, noStore);
  }
  if ("beat" in body.data) {
    await recordBeat(body.data.beat);
    return NextResponse.json({ ok: true }, noStore);
  }
  const lease = await takeLease(body.data.lease);
  return NextResponse.json({ won: Boolean(lease), until: lease?.until ?? null }, noStore);
}
