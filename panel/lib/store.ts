import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Where the panel keeps what the setup wizard creates (the GitHub App's credentials, the session
// key, optional Box and Claude tokens). On Vercel: an Upstash Redis database (free, from the
// Marketplace; Blob's 10,000 free reads a month ran out in days). Locally: a mode-600 file. Where
// a Redis database is added to a factory that used Blob, the first read copies the Blob config
// across once. Nothing here ever goes to the browser.

export interface Store {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
}

const PATHNAME = "software-factory/config.json";

class BlobStore implements Store {
  async read() {
    const { get } = await import("@vercel/blob");
    const res = await get(PATHNAME, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return JSON.parse(await new Response(res.stream).text()) as unknown;
  }
  async write(value: unknown) {
    const { put } = await import("@vercel/blob");
    await put(PATHNAME, JSON.stringify(value), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
  }
}

const REDIS_KEY = "software-factory:config";
const redisEnv = () => {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
};

async function redisCommand(args: string[]): Promise<unknown> {
  const env = redisEnv()!;
  const res = await fetch(env.url, { method: "POST", headers: { authorization: `Bearer ${env.token}`, "content-type": "application/json" }, body: JSON.stringify(args), cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
  if (!res.ok || body.error) throw new Error(`Redis ${args[0]} failed: ${body.error ?? res.status}`);
  return body.result ?? null;
}

class RedisStore implements Store {
  async read() {
    const raw = await redisCommand(["GET", REDIS_KEY]);
    if (typeof raw === "string") return JSON.parse(raw) as unknown;
    // Empty: a factory moving off Blob copies its config once. A Blob failure throws rather than
    // reading as "empty", so a blocked Blob can never lead to a fresh config replacing the real one.
    if (!usingBlob()) return null;
    const old = await new BlobStore().read();
    if (old !== null) await redisCommand(["SET", REDIS_KEY, JSON.stringify(old), "NX"]);
    return old;
  }
  async write(value: unknown) {
    await redisCommand(["SET", REDIS_KEY, JSON.stringify(value)]);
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

export const usingBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export const usingRedis = () => redisEnv() !== null;

export function store(): Store {
  if (usingRedis()) return new RedisStore();
  if (usingBlob()) return new BlobStore();
  return new FileStore(process.env.FACTORY_PANEL_STORE ?? join(homedir(), ".config", "software-factory", "panel.json"));
}
