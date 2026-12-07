import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { config, updateConfig } from "@/lib/config";
import { hashToken, newToken } from "@/lib/join";
import { orchestratorPayload } from "@/lib/orchestrator-payload";

// An orchestrator trades its one-time join token for its configuration and a machine key. The key
// lets it sync settings later (/api/orchestrator/sync); Settings can revoke it.

export async function POST(request: NextRequest) {
  const { token, name } = z.object({ token: z.string().min(20).max(200), name: z.string().max(100).optional() }).parse(await request.json());
  const hash = hashToken(token);
  const c = await config();
  const join = c.joins.find((j) => j.hash === hash);
  if (!join || join.usedAt || join.expiresAt < Date.now()) return NextResponse.json({ error: "This join command expired or was already used. Create a new one in Settings." }, { status: 403 });
  if (!c.app?.installation_id || !c.controlRepo) return NextResponse.json({ error: "Finish setup in the panel first." }, { status: 409 });
  const machineKey = newToken();
  const id = crypto.randomUUID();
  await updateConfig((x) => {
    x.joins = x.joins.map((j) => (j.hash === hash ? { ...j, usedAt: Date.now() } : j));
    x.machines = [...x.machines, { id, name: name || "orchestrator", hash: hashToken(machineKey), placement: join.placement, joinedAt: Date.now() }];
  });
  return NextResponse.json({ ...orchestratorPayload(c, join.placement), machineId: id, machineKey });
}
