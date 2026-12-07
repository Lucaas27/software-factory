import { NextResponse, type NextRequest } from "next/server";
import { config as factoryConfig, isSetUp, refusal } from "./lib/config";
import { exchange } from "./lib/oauth";
import { seal, SESSION_COOKIE, unseal, type Session } from "./lib/session";

// The outer gate. Until setup is finished, everything leads to the setup wizard. After that,
// every page and API route needs an owner session, except sign-in and the orchestrator's join
// endpoints (which check their own one-time token). Pages and actions check the session again.

const SETUP_PATHS = ["/setup", "/api/setup/manifest", "/api/setup/app-created", "/api/setup/installed"];
const PUBLIC_PATHS = ["/login", "/forbidden", "/api/auth/login", "/api/auth/callback", "/api/join", "/api/join/bundle", "/api/orchestrator/sync", "/api/orchestrator/wait", "/api/orchestrator/control", "/install.sh", "/api/webhooks/github"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const c = await factoryConfig();
  if (!isSetUp(c)) {
    if (SETUP_PATHS.includes(pathname)) return NextResponse.next();
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "finish setup first" }, { status: 409 });
    return NextResponse.redirect(new URL("/setup", request.url));
  }
  // Pages on any other address of this deployment move to the one the GitHub App knows, so
  // sign-in cookies and callbacks stay on one host. API calls are left alone for orchestrators.
  if (c.publicUrl && request.nextUrl.origin !== c.publicUrl && !pathname.startsWith("/api/") && pathname !== "/install.sh")
    return NextResponse.redirect(new URL(pathname + request.nextUrl.search, c.publicUrl));
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();
  // Signed in but not finished: everything but the wizard leads back to it.
  if (!c.controlRepo && pathname !== "/setup" && !pathname.startsWith("/api/")) return NextResponse.redirect(new URL("/setup", request.url));
  const session = await unseal(request.cookies.get(SESSION_COOKIE)?.value, c.sessionSecret);
  if (session && !refusal(session.login, session.id, c)) return refreshed(session, c.sessionSecret, c.app!);
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

const REFRESH_MARGIN_MS = 10 * 60_000;

/** Renews GitHub's 8-hour user token in the cookie shortly before it expires. */
async function refreshed(session: Session, secret: string, app: { client_id: string; client_secret: string }) {
  const res = NextResponse.next();
  if (!session.tokenExpiresAt || session.tokenExpiresAt - REFRESH_MARGIN_MS > Date.now() || !session.refreshToken) return res;
  try {
    const grant = await exchange({ client_id: app.client_id, client_secret: app.client_secret, grant_type: "refresh_token", refresh_token: session.refreshToken });
    const maxAge = Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000));
    res.cookies.set(SESSION_COOKIE, await seal({ ...session, ...grant }, secret), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge });
  } catch {
    res.cookies.delete(SESSION_COOKIE); // a refused refresh means signing in again
  }
  return res;
}
