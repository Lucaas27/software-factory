import { NextResponse, type NextRequest } from "next/server";
import { exchange } from "./lib/oauth";
import { seal, SESSION_COOKIE, SESSION_TTL_S, unseal, type Session } from "./lib/session";

// Every page and API route needs a valid owner session, except sign-in itself. Server actions
// and route handlers check the session again (lib/auth.ts); this is the outer gate.

const PUBLIC = ["/login", "/api/auth/login", "/api/auth/callback"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.includes(pathname)) return NextResponse.next();
  const secret = process.env.SESSION_SECRET;
  const session = secret ? await unseal(request.cookies.get(SESSION_COOKIE)?.value, secret) : null;
  if (session) return refreshed(session, secret!);
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

const REFRESH_MARGIN_MS = 10 * 60_000;

/** Renews GitHub's 8-hour user token in the cookie shortly before it expires. */
async function refreshed(session: Session, secret: string) {
  const res = NextResponse.next();
  if (!session.tokenExpiresAt || session.tokenExpiresAt - REFRESH_MARGIN_MS > Date.now() || !session.refreshToken) return res;
  try {
    const grant = await exchange({
      client_id: process.env.GITHUB_APP_CLIENT_ID!,
      client_secret: process.env.GITHUB_APP_CLIENT_SECRET!,
      grant_type: "refresh_token",
      refresh_token: session.refreshToken,
    });
    const next: Session = { ...session, ...grant };
    res.cookies.set(SESSION_COOKIE, await seal(next, secret), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000)) || SESSION_TTL_S });
  } catch {
    res.cookies.delete(SESSION_COOKIE); // a refused refresh means signing in again
  }
  return res;
}
