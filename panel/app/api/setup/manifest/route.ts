import { NextResponse, type NextRequest } from "next/server";
import { config, owners } from "@/lib/config";
import { appManifest, escapeHtml } from "@/lib/manifest";

const STATE = "__Host-factory-setup-state";

/** Sends the App manifest to GitHub; only before an App exists, and only for an owner set at deploy. */
export async function POST(request: NextRequest) {
  const c = await config();
  if (c.app) return NextResponse.redirect(new URL("/setup", request.url), 303);
  const owner = owners()[0];
  if (!owner) return new NextResponse("Set FACTORY_OWNER_LOGINS to your GitHub login first.", { status: 400 });
  const origin = new URL(request.url).origin;
  const state = crypto.randomUUID();
  const manifest = appManifest(origin, owner, c.orchestratorUrl ? `${c.orchestratorUrl}/webhooks/github` : null);
  const html = `<!doctype html><meta charset="utf-8"><title>Creating the GitHub App</title>
<form id="m" method="post" action="https://github.com/settings/apps/new?state=${encodeURIComponent(state)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<p>Sending you to GitHub to create the factory's App…</p><button>Continue</button></form>
<script>document.getElementById("m").submit()</script>`;
  const res = new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; form-action https://github.com" } });
  res.cookies.set(STATE, state, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 900 });
  return res;
}
