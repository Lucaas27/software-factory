import { verifySignature, WAKE_EVENTS } from "@factory/orchestrator/webhook-signature";
import { repoKey } from "@factory/orchestrator/github/port";
import { config } from "@/lib/config";
import { settings } from "@/lib/github";
import { broadcast, JOBS } from "@/lib/realtime";
import { Snapshot } from "@/lib/snapshot";
import { bumpWake } from "@/lib/wake";

// The App's webhook. A verified delivery updates the panel's snapshot of issues and comments, then
// tells open pages (over Realtime) to re-read it, and wakes the joined orchestrators (which long-poll
// /api/orchestrator/wait) when it matters: only for repositories the factory works on, and never for
// the factory's own writes, such as heartbeats, which would otherwise wake the orchestrator into
// writing another one. The panel's own pages do hear the App's writes, since they show them.
export async function POST(request: Request) {
  const c = await config();
  const raw = await request.text();
  if (!c.app?.webhook_secret || !verifySignature(c.app.webhook_secret, raw, request.headers.get("x-hub-signature-256"))) return new Response("bad signature", { status: 401 });
  const event = request.headers.get("x-github-event") ?? "";
  const payload = JSON.parse(raw) as { sender?: { login?: string } };
  const repo = await new Snapshot().apply(event, payload);
  if (WAKE_EVENTS.has(event) && repo) {
    const s = await settings().catch(() => null);
    if (s?.repos[repoKey(repo)]?.enabled === true) {
      await broadcast(JOBS, "changed", { event });
      if (payload.sender?.login !== `${c.app.slug}[bot]`) await bumpWake();
    }
  }
  return new Response(null, { status: 204 });
}
