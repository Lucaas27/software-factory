import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { publicOrigin } from "@/lib/public-url";
import { STATE_COOKIE } from "@/lib/session";

export async function GET(request: NextRequest) {
  const c = await config();
  const app = c.app;
  if (!app) return NextResponse.redirect(new URL("/setup", request.url));
  // GitHub only accepts the callback the App was registered with, so sign in on that host.
  const origin = await publicOrigin(c, request.nextUrl.origin);
  if (origin !== request.nextUrl.origin) return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, origin));
  const state = crypto.randomUUID();
  const next = request.nextUrl.searchParams.get("next");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", app.client_id);
  url.searchParams.set("redirect_uri", `${origin}/api/auth/callback`);
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url);
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  res.cookies.set(STATE_COOKIE, JSON.stringify({ state, next: safeNext }), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
