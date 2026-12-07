// A sealed session cookie: AES-256-GCM over JSON with a key derived from SESSION_SECRET.
// It holds the owner's login and their GitHub user token, so panel actions act as them.

export const SESSION_COOKIE = "__Host-factory-session";
export const STATE_COOKIE = "__Host-factory-oauth-state";
export const SESSION_TTL_S = 7 * 24 * 60 * 60;

export type Session = {
  login: string;
  /** GitHub account id; sessions from before it was recorded have none and must sign in again once pinned. */
  id?: number;
  avatar: string | null;
  token: string;
  /** Epoch ms when the user token expires; null when it doesn't. */
  tokenExpiresAt: number | null;
  refreshToken: string | null;
  expiresAt: number;
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key(secret: string) {
  const material = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("software-factory-session"), info: enc.encode("v1") }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(session: Session, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret), enc.encode(JSON.stringify(session))));
  return `${b64url(iv)}.${b64url(data)}`;
}

/** The session in a cookie value; null when it is missing, tampered with, or expired. */
export async function unseal(value: string | undefined, secret: string, now = Date.now()): Promise<Session | null> {
  if (!value) return null;
  const [iv, data] = value.split(".");
  if (!iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) }, await key(secret), fromB64url(data));
    const session = JSON.parse(dec.decode(plain)) as Session;
    return session.expiresAt > now ? session : null;
  } catch {
    return null;
  }
}
