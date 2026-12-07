import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { config, owners, updateConfig } from "@/lib/config";

const STATE = "__Host-factory-setup-state";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code || request.nextUrl.searchParams.get("state") !== request.cookies.get(STATE)?.value) return new NextResponse("Setup link expired. Start again from /setup.", { status: 400 });
  if ((await config()).app) return NextResponse.redirect(new URL("/setup", request.url));

  const res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "user-agent": "software-factory-panel" },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 201) return new NextResponse(`GitHub answered ${res.status}. Delete any half-made app under github.com/settings/apps and try again.`, { status: 502 });
  const app = z
    .object({ id: z.number(), slug: z.string(), owner: z.object({ login: z.string() }), client_id: z.string(), client_secret: z.string(), webhook_secret: z.string().nullable(), pem: z.string() })
    .parse(await res.json());
  // Whoever created the App must be the owner named at deploy time, so a stranger who finds a
  // fresh deployment first can't take it over.
  if (!owners().includes(app.owner.login.toLowerCase())) return new NextResponse(`The App belongs to ${app.owner.login}, who isn't an owner of this factory. Delete it under github.com/settings/apps.`, { status: 403 });

  await updateConfig((c) => {
    c.app = { ...app, owner: app.owner.login };
    c.publicUrl = request.nextUrl.origin;
  });
  const out = NextResponse.redirect(`https://github.com/apps/${app.slug}/installations/new`);
  out.cookies.delete(STATE);
  return out;
}
