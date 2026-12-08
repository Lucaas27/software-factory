import { afterAll, beforeAll, expect, test } from "bun:test";

const realFetch = globalThis.fetch;
beforeAll(() => {
  process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
  process.env.UPSTASH_REDIS_REST_TOKEN = "t";
});
afterAll(() => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  globalThis.fetch = realFetch;
});
const { store } = await import("../lib/store");

const data = new Map<string, string>();
const calls: string[][] = [];
globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
  const args = JSON.parse(String(init.body)) as string[];
  calls.push(args);
  if (args[0] === "GET") return Response.json({ result: data.get(args[1]!) ?? null });
  if (args[0] === "SET") {
    if (args[3] === "NX" && data.has(args[1]!)) return Response.json({ result: null });
    data.set(args[1]!, args[2]!);
    return Response.json({ result: "OK" });
  }
  return Response.json({ error: "unknown" }, { status: 400 });
}) as unknown as typeof fetch;

test("reads null when empty, then round-trips a value", async () => {
  expect(await store().read()).toBeNull();
  await store().write({ a: 1 });
  expect(await store().read()).toEqual({ a: 1 });
});

test("a failing Redis throws instead of reading as empty", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "NOPERM" }, { status: 401 })) as unknown as typeof fetch;
  await expect(store().read()).rejects.toThrow(/NOPERM/);
  globalThis.fetch = real;
});
