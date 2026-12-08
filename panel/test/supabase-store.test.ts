import { afterAll, beforeAll, expect, test } from "bun:test";

const realFetch = globalThis.fetch;
const rows = new Map<string, unknown>();
const calls: { method: string; url: string; prefer?: string }[] = [];

beforeAll(() => {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ method: init.method!, url, prefer: headers.prefer });
    if (init.method === "GET") return Response.json(rows.has("config") ? [{ value: rows.get("config") }] : []);
    const body = JSON.parse(String(init.body)) as { key: string; value: unknown };
    if (!(headers.prefer ?? "").includes("ignore-duplicates") || !rows.has(body.key)) rows.set(body.key, body.value);
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
});
afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  globalThis.fetch = realFetch;
});

test("reads null when empty, then round-trips a value with the service key", async () => {
  const { store } = await import("../lib/store");
  expect(await store().read()).toBeNull();
  await store().write({ a: 1 });
  expect(await store().read()).toEqual({ a: 1 });
  expect(calls.at(-1)!.url).toContain("/rest/v1/software_factory_kv");
});

test("a failing Supabase throws instead of reading as empty", async () => {
  const { store } = await import("../lib/store");
  const prev = globalThis.fetch;
  globalThis.fetch = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
  await expect(store().read()).rejects.toThrow(/401/);
  globalThis.fetch = prev;
});

test("a new-style sb_secret key goes in apikey only, not as a Bearer token", async () => {
  const { store } = await import("../lib/store");
  const prev = globalThis.fetch;
  let seen: Record<string, string> = {};
  globalThis.fetch = (async (_u: string, init: RequestInit) => { seen = init.headers as Record<string, string>; return Response.json([]); }) as unknown as typeof fetch;
  process.env.SUPABASE_SECRET_KEY = "sb_secret_abc";
  await store().read();
  delete process.env.SUPABASE_SECRET_KEY;
  globalThis.fetch = prev;
  expect(seen.apikey).toBe("sb_secret_abc");
  expect(seen.authorization).toBeUndefined();
});

test("runtime values are stored with an expiry and read back until it passes", async () => {
  const { runtimeKv } = await import("../lib/store");
  const prev = globalThis.fetch;
  const rowsByKey = new Map<string, unknown>();
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const key = decodeURIComponent(/key=eq\.([^&]+)/.exec(url)?.[1] ?? "");
    if (init.method === "GET") return Response.json(rowsByKey.has(key) ? [{ value: rowsByKey.get(key) }] : []);
    if (init.method === "DELETE") { rowsByKey.delete(key); return new Response(null, { status: 204 }); }
    const body = JSON.parse(String(init.body)) as { key: string; value: unknown };
    rowsByKey.set(body.key, body.value);
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  await runtimeKv.set("lease", { holder: "a" }, 60);
  expect(await runtimeKv.get("lease")).toEqual({ holder: "a" });
  await runtimeKv.set("old", 1, -1);
  expect(await runtimeKv.get("old")).toBeNull();
  await runtimeKv.delete("lease");
  expect(await runtimeKv.get("lease")).toBeNull();
  globalThis.fetch = prev;
});
