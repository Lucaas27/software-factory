import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { hashToken } from "@/lib/join";
import { bundleBuild } from "@/lib/build";
import { updateRequestedAt, waitForWake } from "@/lib/wake";

// Joined orchestrators hold this open to hear about GitHub webhooks within a second, even on a
// laptop with no public address. Off Vercel the request is held open. On Vercel's free plan a
// held request counts as provisioned memory for its whole life (360 GB-hours a month), which two
// always-on machines would use up, so it answers at once and orchestrators ask every 25 seconds.
export const maxDuration = 60;
const HOLD_MS = process.env.VERCEL ? 0 : 50_000;

export async function GET(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const c = await config();
  if (!key || !c.machines.some((m) => m.hash === hashToken(key))) return NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });
  const after = Number(request.nextUrl.searchParams.get("after") ?? "0") || 0;
  const wake = await waitForWake(after, HOLD_MS, request.signal);
  return NextResponse.json({ wake, build: bundleBuild(), update: await updateRequestedAt() }, { headers: { "cache-control": "no-store" } });
}
