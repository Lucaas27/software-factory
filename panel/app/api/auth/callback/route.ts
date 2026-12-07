import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { exchange, githubUser } from "@/lib/oauth";
import { seal, SESSION_COOKIE, SESSION_TTL_S, STATE_COOKIE } from "@/lib/session";

export async function GET(request: NextRequest) {
  const raw = request.cookies.get(STATE_COOKIE)?.value;
  const saved = raw ? (JSON.parse(raw) as { state: string; next: string }) : null;
  const code = request.nextUrl.searchParams.get("code");
  if (!saved || !code || request.nextUrl.searchParams.get("state") !== saved.state) return new NextResponse("Sign-in expired. Try again.", { status: 400 });

  const e = env();
  const grant = await exchange({ client_id: e.GITHUB_APP_CLIENT_ID, client_secret: e.GITHUB_APP_CLIENT_SECRET, code, redirect_uri: new URL("/api/auth/callback", request.url).href });
  const user = await githubUser(grant.token);
  if (!e.FACTORY_OWNER_LOGINS.includes(user.login.toLowerCase())) return new NextResponse(`${user.login} isn't allowed into this factory.`, { status: 403 });

  const res = NextResponse.redirect(new URL(saved.next, request.url));
  const sealed = await seal({ ...user, ...grant, expiresAt: Date.now() + SESSION_TTL_S * 1000 }, e.SESSION_SECRET);
  res.cookies.set(SESSION_COOKIE, sealed, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S });
  res.cookies.delete(STATE_COOKIE);
  return res;
}
