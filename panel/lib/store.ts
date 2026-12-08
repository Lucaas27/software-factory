import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Where the panel keeps what the setup wizard creates (the GitHub App's credentials, the session
// key, optional Box and Claude tokens). On Vercel: a Supabase table (see
// docs/supabase.sql). Self-hosted or local: a mode-600 file. Nothing here ever goes to the browser.

export interface Store {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
}

const SB_TABLE = "software_factory_kv";
const SB_KEY = "config";
export const supabaseEnv = () => {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
};

export async function supabase(method: "GET" | "POST" | "DELETE", query: string, body?: unknown, prefer?: string, table = SB_TABLE): Promise<unknown> {
  const env = supabaseEnv()!;
  const res = await fetch(`${env.url}/rest/v1/${table}${query}`, {
    method,
    headers: { apikey: env.key, ...(env.key.startsWith("sb_") ? {} : { authorization: `Bearer ${env.key}` }), "content-type": "application/json", ...(prefer ? { prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${method} failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** Short-lived runtime values (heartbeats, claim lease, live output) in the same table, each row carrying its own expiry. */
export const runtimeKv = {
  async get(key: string): Promise<unknown> {
    const rows = (await supabase("GET", `?key=eq.${encodeURIComponent(key)}&select=value`)) as { value: { exp: number; v: unknown } }[] | null;
    const row = rows?.[0]?.value;
    return row && row.exp > Date.now() ? row.v : null;
  },
  async set(key: string, v: unknown, ttlSeconds: number): Promise<void> {
    await supabase("POST", "?on_conflict=key", { key, value: { exp: Date.now() + ttlSeconds * 1000, v }, updated_at: new Date().toISOString() }, "resolution=merge-duplicates,return=minimal");
    // Expired rows are never read again, so now and then drop them to stay inside the free 500 MB.
    // Config and other kept rows have no "exp" field, so this filter never matches them.
    if (Math.random() < 0.02) await this.purgeExpired().catch(() => {});
  },
  async purgeExpired(now = Date.now()): Promise<void> {
    await supabase("DELETE", `?value->>exp=lt.${now}`, undefined, "return=minimal");
  },
  async delete(key: string): Promise<void> {
    await supabase("DELETE", `?key=eq.${encodeURIComponent(key)}`, undefined, "return=minimal");
  },
};

/** One day's spend on one job or idea, as the Spend page counts it (see docs/supabase.sql). */
export type SpendRecord = { day: string; key: string; repo: string; model: string; label: string; href: string | null; usd: number };

const SPEND_TABLE = "software_factory_spend";
const SPEND_COLUMNS = "day,key,repo,model,label,href,usd";
const inList = (keys: string[]) => `(${keys.map((k) => `"${k.replace(/["\\]/g, "\\$&")}"`).join(",")})`;

/**
 * Spend history, so the Spend page keeps counting work whose issue GitHub no longer shows it
 * (deleted, transferred, or a repo taken out of the factory). GitHub stays the source of truth for
 * every job it still shows: `replace` swaps all saved days of each job it is given for the new ones.
 */
export const spendHistory = {
  /** Writes only the jobs whose saved days differ from GitHub's, so viewing the page rarely writes at all. */
  async replace(records: SpendRecord[]): Promise<void> {
    const fresh = new Map<string, SpendRecord[]>();
    for (const r of records) fresh.set(r.key, [...(fresh.get(r.key) ?? []), ...(r.usd > 0 ? [r] : [])]);
    const keys = [...fresh.keys()];
    const saved = new Map<string, SpendRecord[]>();
    for (let i = 0; i < keys.length; i += 100) {
      const rows = (await supabase("GET", `?select=${SPEND_COLUMNS}&key=in.${encodeURIComponent(inList(keys.slice(i, i + 100)))}`, undefined, undefined, SPEND_TABLE)) as SpendRecord[] | null;
      for (const r of rows ?? []) saved.set(r.key, [...(saved.get(r.key) ?? []), { ...r, day: String(r.day).slice(0, 10), usd: Number(r.usd) }]);
    }
    const changed = keys.filter((k) => sameDays(saved.get(k) ?? [], fresh.get(k)!) === false);
    for (let i = 0; i < changed.length; i += 100) {
      await supabase("DELETE", `?key=in.${encodeURIComponent(inList(changed.slice(i, i + 100)))}`, undefined, "return=minimal", SPEND_TABLE);
    }
    const rows = changed.flatMap((k) => fresh.get(k)!);
    if (rows.length === 0) return;
    const updated_at = new Date().toISOString();
    await supabase("POST", "?on_conflict=day,key", rows.map((r) => ({ ...r, updated_at })), "resolution=merge-duplicates,return=minimal", SPEND_TABLE);
  },
  async all(): Promise<SpendRecord[]> {
    const rows = (await supabase("GET", `?select=${SPEND_COLUMNS}&order=day.asc&limit=50000`, undefined, undefined, SPEND_TABLE)) as SpendRecord[] | null;
    return (rows ?? []).map((r) => ({ ...r, day: String(r.day).slice(0, 10), usd: Number(r.usd) }));
  },
};

const dayLine = (r: SpendRecord) => [r.day, r.repo, r.model, r.label, r.href ?? "", r.usd.toFixed(6)].join("\u0000");

/** Whether a job's saved days already match the fresh ones, ignoring order. */
export function sameDays(saved: SpendRecord[], fresh: SpendRecord[]): boolean {
  if (saved.length !== fresh.length) return false;
  const a = saved.map(dayLine).sort();
  const b = fresh.map(dayLine).sort();
  return a.every((line, i) => line === b[i]);
}

/** Drops the per-day spend rows the first spend history kept in the key-value table (replaced by software_factory_spend). */
export async function purgeLegacySpendRows(): Promise<void> {
  await supabase("DELETE", `?key=like.${encodeURIComponent("spend:day:*")}`, undefined, "return=minimal");
}

export type SupabaseUsage = { dbBytes: number; storageBytes: number; files: number };

/** Database and Storage sizes, from a function only the service key may call (see docs/supabase.sql). */
export async function supabaseUsage(): Promise<SupabaseUsage | null> {
  if (!usingSupabase()) return null;
  const row = (await supabase("POST", "", {}, undefined, "rpc/software_factory_usage").catch(() => null)) as { db_bytes?: number; storage_bytes?: number; files?: number } | null;
  if (!row || typeof row.db_bytes !== "number") return null;
  return { dbBytes: row.db_bytes, storageBytes: Number(row.storage_bytes ?? 0), files: Number(row.files ?? 0) };
}

/** One row of a key-value table (see docs/supabase.sql), reached with the service key, which only the panel holds. */
class SupabaseStore implements Store {
  async read() {
    const rows = (await supabase("GET", `?key=eq.${SB_KEY}&select=value`)) as { value: unknown }[] | null;
    if (rows?.[0]) return rows[0].value;
    return null;
  }
  async write(value: unknown) {
    await supabase("POST", "?on_conflict=key", { key: SB_KEY, value, updated_at: new Date().toISOString() }, "resolution=merge-duplicates,return=minimal");
  }
}

class FileStore implements Store {
  constructor(private readonly path: string) {}
  async read() {
    return existsSync(/*turbopackIgnore: true*/ this.path) ? (JSON.parse(readFileSync(/*turbopackIgnore: true*/ this.path, "utf8")) as unknown) : null;
  }
  async write(value: unknown) {
    mkdirSync(/*turbopackIgnore: true*/ dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.${process.pid}`;
    writeFileSync(/*turbopackIgnore: true*/ temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(/*turbopackIgnore: true*/ temp, this.path);
  }
}

export const usingSupabase = () => supabaseEnv() !== null;

export function store(): Store {
  if (usingSupabase()) return new SupabaseStore();
  return new FileStore(process.env.FACTORY_PANEL_STORE ?? join(homedir(), ".config", "software-factory", "panel.json"));
}
