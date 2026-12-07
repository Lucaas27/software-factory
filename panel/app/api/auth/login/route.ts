import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { STATE_COOKIE } from "@/lib/session";

export async function GET(request: NextRequest) {
  const state = crypto.randomUUID();
  const next = request.nextUrl.searchParams.get("next");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", env().GITHUB_APP_CLIENT_ID);
  url.searchParams.set("redirect_uri", new URL("/api/auth/callback", request.url).href);
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url);
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  res.cookies.set(STATE_COOKIE, JSON.stringify({ state, next: safeNext }), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
