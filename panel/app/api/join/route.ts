import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { config, updateConfig } from "@/lib/config";
import { hashToken, newToken } from "@/lib/join";
import { orchestratorPayload } from "@/lib/orchestrator-payload";

// An orchestrator trades its one-time join token for its configuration and a machine key. The key
// lets it sync settings later (/api/orchestrator/sync); Settings can revoke it.

/**
 * docker compose shares FACTORY_BOOTSTRAP_TOKEN between the panel and its orchestrator, so the
 * orchestrator joins by itself once setup is done. It is honoured only on the private network:
 * the Caddyfile marks every request it proxies with X-Factory-Public, and those are refused.
 */
const PUBLIC_MARK = "x-factory-public";
function isBootstrap(request: NextRequest, token: string) {
  const secret = process.env.FACTORY_BOOTSTRAP_TOKEN;
  if (!secret || secret.length < 32 || request.headers.has(PUBLIC_MARK)) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const { token, name } = z.object({ token: z.string().min(20).max(200), name: z.string().max(100).optional() }).parse(await request.json());
  const hash = hashToken(token);
  const c = await config({ fresh: true });
  const join = isBootstrap(request, token) ? { hash, expiresAt: Infinity, placement: "host" as const, usedAt: null } : c.joins.find((j) => j.hash === hash);
  if (!join || join.usedAt || join.expiresAt < Date.now()) return NextResponse.json({ error: "This join command expired or was already used. Create a new one in Settings." }, { status: 403 });
  if (!c.app?.installation_id) return NextResponse.json({ error: "Finish setup in the panel first." }, { status: 409 });
  const machineKey = newToken();
  const id = crypto.randomUUID();
  await updateConfig((x) => {
    x.joins = x.joins.map((j) => (j.hash === hash ? { ...j, usedAt: Date.now() } : j));
    const machineName = name || "orchestrator";
    // Joining again under a paused name keeps it paused, and its claim switch: a pause and a switch are the owner's, not the key's.
    const paused = x.machines.some((m) => m.name === machineName && m.paused);
    const claims = x.machines.find((m) => m.name === machineName)?.claims ?? true;
    x.machines = [...x.machines, { id, name: machineName, hash: hashToken(machineKey), placement: join.placement, joinedAt: Date.now(), paused, claims }];
  });
  return NextResponse.json({ ...orchestratorPayload(c, join.placement), machineId: id, machineKey });
}
