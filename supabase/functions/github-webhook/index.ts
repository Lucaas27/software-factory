// GitHub's webhook, received on Supabase instead of the Vercel panel, so a firewall or an outage
// there can't stop the factory from waking up. It checks GitHub's signature with the secret in the
// panel's config row, and for the repositories the factory works on it moves the wake number that
// orchestrators wait for (the same row the panel's /api/orchestrator/wait reads) and broadcasts it
// on Realtime. It then hands the same delivery on to the panel, best effort, so the panel's cache
// of issues and comments keeps up; if the panel is unreachable the cache heals itself within 15
// minutes. Keep WAKE_EVENTS, the topic and the row formats in step with orchestrator/src/webhook-signature.ts,
// panel/lib/realtime.ts and panel/lib/wake.ts.

const WAKE_EVENTS = new Set(["issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_suite"]);
const WAKE_TTL_MS = 7 * 24 * 3600 * 1000;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function validSignature(secret: string, raw: string, header: string | null): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  return sameString(`sha256=${await hmacHex(secret, raw)}`, header);
}

type Config = { app?: { slug?: string; webhook_secret?: string | null } | null; settings?: { repos?: Record<string, { enabled?: boolean }> } | null; publicUrl?: string | null };

const secretKey = (): string => {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>;
    return parsed.default ?? Object.values(parsed)[0] ?? "";
  }
  return Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
};

const headers = (key: string, extra: Record<string, string> = {}) => ({ apikey: key, ...(key.startsWith("sb_") ? {} : { authorization: `Bearer ${key}` }), ...extra });

async function rest(url: string, key: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${url}/rest/v1/software_factory_kv${path}`, { ...init, headers: headers(key, { "content-type": "application/json", ...((init.headers as Record<string, string>) ?? {}) }) });
  if (!res.ok) throw new Error(`database ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

async function bumpWake(url: string, key: string): Promise<number> {
  const rows = (await rest(url, key, "?key=eq.wake&select=value")) as { value: { v?: unknown } }[] | null;
  const current = typeof rows?.[0]?.value?.v === "number" ? (rows[0].value.v as number) : 0;
  const next = Math.max(Date.now(), current + 1);
  await rest(url, key, "?on_conflict=key", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ key: "wake", value: { exp: Date.now() + WAKE_TTL_MS, v: next }, updated_at: new Date().toISOString() }),
  });
  // Listening orchestrators hear this at once; those that miss it poll the row.
  try {
    const topic = `sf-${(await hmacHex(key, "realtime:wake")).slice(0, 40)}`;
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: headers(key, { "content-type": "application/json" }),
      body: JSON.stringify({ messages: [{ topic, event: "wake", payload: { wake: next }, private: false }] }),
      signal: AbortSignal.timeout(3000),
    });
  } catch (err) {
    console.error("realtime broadcast failed:", err instanceof Error ? err.message : err);
  }
  return next;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const key = secretKey();
  if (!url || !key) return new Response("not configured", { status: 500 });

  const raw = await req.text();
  let config: Config | null = null;
  try {
    const rows = (await rest(url, key, "?key=eq.config&select=value")) as { value: Config }[] | null;
    config = rows?.[0]?.value ?? null;
  } catch (err) {
    console.error("config unreadable:", err instanceof Error ? err.message : err);
    return new Response("unavailable", { status: 503 });
  }
  const secret = config?.app?.webhook_secret;
  if (!secret || !(await validSignature(secret, raw, req.headers.get("x-hub-signature-256")))) return new Response("bad signature", { status: 401 });

  const event = req.headers.get("x-github-event") ?? "";
  let payload: { sender?: { login?: string }; repository?: { name: string; owner: { login: string } } };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("bad payload", { status: 400 });
  }

  const repo = payload.repository ? `${payload.repository.owner.login}/${payload.repository.name}` : null;
  const ownWrite = payload.sender?.login === `${config?.app?.slug}[bot]`;
  const enabled = repo ? Object.entries(config?.settings?.repos ?? {}).some(([k, v]) => k.toLowerCase() === repo.toLowerCase() && v?.enabled === true) : false;
  const wake = WAKE_EVENTS.has(event) && repo !== null && enabled && !ownWrite ? bumpWake(url, key) : Promise.resolve(null);

  // The panel keeps its cache of issues and comments from the same delivery. Best effort.
  const panel = config?.publicUrl
    ? fetch(`${config.publicUrl.replace(/\/$/, "")}/api/webhooks/github`, {
        method: "POST",
        headers: { "content-type": req.headers.get("content-type") ?? "application/json", "x-github-event": event, "x-hub-signature-256": req.headers.get("x-hub-signature-256") ?? "", "x-factory-relay": "supabase" },
        body: raw,
        signal: AbortSignal.timeout(8000),
      }).catch((err) => console.error("panel relay failed:", err instanceof Error ? err.message : err))
    : Promise.resolve();

  await Promise.allSettled([wake, panel]);
  return new Response(null, { status: 204 });
});
