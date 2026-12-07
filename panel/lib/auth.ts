import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { config, refusal } from "./config";
import { SESSION_COOKIE, unseal, type Session } from "./session";

export async function currentSession(): Promise<Session | null> {
  const c = await config();
  const session = await unseal((await cookies()).get(SESSION_COOKIE)?.value, c.sessionSecret);
  return session && !refusal(session.login, session.id, c) ? session : null;
}

/** The signed-in owner, or a redirect to sign-in. Call at the top of every page and action. */
export async function requireOwner(): Promise<Session> {
  const session = await currentSession();
  if (!session) redirect("/login");
  return session;
}

/** For route handlers that change something: the request must come from this site. */
export async function requireSameOrigin() {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!origin || !host || new URL(origin).host !== host) throw new Error("cross-site request refused");
}
