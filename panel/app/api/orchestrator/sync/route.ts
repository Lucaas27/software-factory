import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { hashToken } from "@/lib/join";
import { orchestratorPayload } from "@/lib/orchestrator-payload";

// A joined orchestrator fetches its current settings and secrets with its machine key.

export async function GET(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const c = await config({ fresh: true });
  const machine = key ? c.machines.find((m) => m.hash === hashToken(key)) : undefined;
  if (!machine) return NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });
  if (!c.app?.installation_id || !c.controlRepo) return NextResponse.json({ error: "Setup isn't finished." }, { status: 409 });
  return NextResponse.json(orchestratorPayload(c, machine.placement), { headers: { "cache-control": "no-store" } });
}
