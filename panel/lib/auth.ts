import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "./env";
import { SESSION_COOKIE, unseal, type Session } from "./session";

/** The signed-in owner, or a redirect to sign-in. Call at the top of every page and action. */
export async function requireOwner(): Promise<Session> {
  const session = await unseal((await cookies()).get(SESSION_COOKIE)?.value, env().SESSION_SECRET);
  if (!session || !env().FACTORY_OWNER_LOGINS.includes(session.login.toLowerCase())) redirect("/login");
  return session;
}

/** For route handlers that change something: the request must come from this site. */
export async function requireSameOrigin() {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!origin || !host || new URL(origin).host !== host) throw new Error("cross-site request refused");
}
