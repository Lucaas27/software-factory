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
