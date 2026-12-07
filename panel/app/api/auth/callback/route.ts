import { NextResponse, type NextRequest } from "next/server";
import { config, owners, updateConfig } from "@/lib/config";
import { exchange, githubUser } from "@/lib/oauth";
import { seal, SESSION_COOKIE, SESSION_TTL_S, STATE_COOKIE } from "@/lib/session";

export async function GET(request: NextRequest) {
  const raw = request.cookies.get(STATE_COOKIE)?.value;
  const saved = raw ? (JSON.parse(raw) as { state: string; next: string }) : null;
  const code = request.nextUrl.searchParams.get("code");
  if (!saved || !code || request.nextUrl.searchParams.get("state") !== saved.state) return new NextResponse("Sign-in expired. Try again.", { status: 400 });

  const c = await config();
  if (!c.app) return NextResponse.redirect(new URL("/setup", request.url));
  const grant = await exchange({ client_id: c.app.client_id, client_secret: c.app.client_secret, code, redirect_uri: new URL("/api/auth/callback", request.url).href });
  const user = await githubUser(grant.token);
  if (!owners().includes(user.login.toLowerCase())) return new NextResponse(`${user.login} isn't allowed into this factory.`, { status: 403 });
  if (!c.ownerIdentity) await updateConfig((x) => void (x.ownerIdentity = { login: user.login, id: user.id }));

  const res = NextResponse.redirect(new URL(saved.next, request.url));
  const sealed = await seal({ login: user.login, avatar: user.avatar, ...grant, expiresAt: Date.now() + SESSION_TTL_S * 1000 }, c.sessionSecret);
  res.cookies.set(SESSION_COOKIE, sealed, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S });
  res.cookies.delete(STATE_COOKIE);
  return res;
}
