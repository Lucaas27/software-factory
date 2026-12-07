import { createHmac, timingSafeEqual } from "node:crypto";

// On an always-on host GitHub's webhooks wake the loop at once instead of at the next poll.
// The payload is not trusted for state: a verified delivery only triggers a tick, which re-reads GitHub.

export function verifySignature(secret: string, raw: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const WAKE_EVENTS = new Set(["issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_suite"]);

export function serveWebhooks(port: number, secret: string, wake: (event: string) => void) {
  return Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/healthz") return new Response("ok");
      if (url.pathname !== "/webhooks/github" || request.method !== "POST") return new Response("not found", { status: 404 });
      const raw = await request.text();
      if (!verifySignature(secret, raw, request.headers.get("x-hub-signature-256"))) return new Response("bad signature", { status: 401 });
      const event = request.headers.get("x-github-event") ?? "";
      if (WAKE_EVENTS.has(event)) wake(event);
      return new Response(null, { status: 204 });
    },
  });
}
