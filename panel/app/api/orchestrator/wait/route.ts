import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { hashToken } from "@/lib/join";
import { bundleBuild } from "@/lib/build";
import { updateRequestedAt, waitForWake } from "@/lib/wake";

// Joined orchestrators hold this open to hear about GitHub webhooks within a second, even on a
// laptop with no public address. Waiting costs almost no CPU on Fluid compute.
export const maxDuration = 60;
const HOLD_MS = 50_000;

export async function GET(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const c = await config();
  if (!key || !c.machines.some((m) => m.hash === hashToken(key))) return NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });
  const after = Number(request.nextUrl.searchParams.get("after") ?? "0") || 0;
  const wake = await waitForWake(after, HOLD_MS, request.signal);
  return NextResponse.json({ wake, build: bundleBuild(), update: await updateRequestedAt() }, { headers: { "cache-control": "no-store" } });
}
