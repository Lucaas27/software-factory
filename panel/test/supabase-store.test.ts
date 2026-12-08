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

test("spend history replaces every saved day of the jobs it is given and reads them all back", async () => {
  const { spendHistory } = await import("../lib/store");
  const prev = globalThis.fetch;
  let table: Record<string, unknown>[] = [{ day: "2026-12-01", key: 'a/b#1', usd: 5 }, { day: "2026-12-01", key: "gone#2", usd: 1 }];
  const seen: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push(`${init.method} ${url}`);
    expect(url).toContain("/rest/v1/software_factory_spend");
    if (init.method === "DELETE") {
      const keys = JSON.parse(`[${decodeURIComponent(/key=in\.\((.*)\)/.exec(url)![1]!)}]`) as string[];
      table = table.filter((r) => !keys.includes(r.key as string));
      return new Response(null, { status: 204 });
    }
    if (init.method === "POST") { table.push(...(JSON.parse(String(init.body)) as Record<string, unknown>[])); return new Response(null, { status: 201 }); }
    return Response.json(table);
  }) as unknown as typeof fetch;
  await spendHistory.replace([
    { day: "2026-12-02", key: 'a/b#1', repo: "a/b", model: "m", label: 'a/b#1 "Quote"', href: null, usd: 2 },
    { day: "2026-12-03", key: 'a/b#1', repo: "a/b", model: "m", label: "x", href: null, usd: 0 },
  ]);
  const all = await spendHistory.all();
  globalThis.fetch = prev;
  expect(all.map((r) => [r.key, r.day, r.usd])).toEqual([["gone#2", "2026-12-01", 1], ["a/b#1", "2026-12-02", 2]]);
  expect(seen[2]).toContain("on_conflict=day,key");
});

test("spend history leaves unchanged jobs alone and rewrites only the ones that changed", async () => {
  const { spendHistory } = await import("../lib/store");
  const prev = globalThis.fetch;
  const base = { repo: "a/b", model: "m", label: "x", href: null };
  const saved = [{ day: "2026-12-01", key: "a/b#1", ...base, usd: 5 }, { day: "2026-12-01", key: "a/b#2", ...base, usd: 1 }];
  const writes: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method === "GET") return Response.json(saved);
    writes.push(`${init.method} ${decodeURIComponent(url)} ${init.body ?? ""}`);
    return new Response(null, { status: init.method === "DELETE" ? 204 : 201 });
  }) as unknown as typeof fetch;
  await spendHistory.replace([{ day: "2026-12-01", key: "a/b#1", ...base, usd: 5 }, { day: "2026-12-01", key: "a/b#2", ...base, usd: 3 }]);
  const unchanged = writes.length;
  writes.length = 0;
  await spendHistory.replace([{ day: "2026-12-01", key: "a/b#1", ...base, usd: 5 }, { day: "2026-12-01", key: "a/b#2", ...base, usd: 1 }]);
  globalThis.fetch = prev;
  expect(unchanged).toBe(2);
  expect(writes.length).toBe(0);
});

test("sameDays ignores order and catches any changed figure", async () => {
  const { sameDays } = await import("../lib/store");
  const r = (day: string, usd: number) => ({ day, key: "k", repo: "a/b", model: "m", label: "x", href: null, usd });
  expect(sameDays([r("2026-12-01", 1), r("2026-12-02", 2)], [r("2026-12-02", 2), r("2026-12-01", 1)])).toBe(true);
  expect(sameDays([r("2026-12-01", 1)], [r("2026-12-01", 1.5)])).toBe(false);
  expect(sameDays([r("2026-12-01", 1)], [])).toBe(false);
});

test("Supabase usage comes from the service-only function", async () => {
  const { supabaseUsage } = await import("../lib/store");
  const prev = globalThis.fetch;
  let seen = "";
  globalThis.fetch = (async (url: string, init: RequestInit) => { seen = `${init.method} ${url}`; return Response.json({ db_bytes: 11818675, storage_bytes: 2048, files: 3 }); }) as unknown as typeof fetch;
  const usage = await supabaseUsage();
  globalThis.fetch = prev;
  expect(seen).toBe("POST https://x.supabase.co/rest/v1/rpc/software_factory_usage");
  expect(usage).toEqual({ dbBytes: 11818675, storageBytes: 2048, files: 3 });
});

test("purging expired runtime rows only filters on the expiry field", async () => {
  const { runtimeKv } = await import("../lib/store");
  const prev = globalThis.fetch;
  let seen = "";
  globalThis.fetch = (async (url: string, init: RequestInit) => { seen = `${init.method} ${decodeURIComponent(url)}`; return new Response(null, { status: 204 }); }) as unknown as typeof fetch;
  await runtimeKv.purgeExpired(1796766000000);
  globalThis.fetch = prev;
  expect(seen).toContain("DELETE");
  expect(seen).toContain("value->>exp=lt.1796766000000");
});
