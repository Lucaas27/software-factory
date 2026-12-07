import { verifySignature, WAKE_EVENTS } from "@factory/orchestrator/webhook-signature";
import { config } from "@/lib/config";
import { bumpWake } from "@/lib/wake";

// The App's webhook. A verified delivery wakes the joined orchestrators, which long-poll
// /api/orchestrator/wait, so they pick up work at once wherever they run. The payload itself is
// never trusted for state: a wake only makes them re-read GitHub.
export async function POST(request: Request) {
  const c = await config();
  const raw = await request.text();
  if (!c.app?.webhook_secret || !verifySignature(c.app.webhook_secret, raw, request.headers.get("x-hub-signature-256"))) return new Response("bad signature", { status: 401 });
  if (WAKE_EVENTS.has(request.headers.get("x-github-event") ?? "")) await bumpWake();
  return new Response(null, { status: 204 });
}
