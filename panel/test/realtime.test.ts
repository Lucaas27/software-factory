import { afterEach, expect, test } from "bun:test";
import { activityChannel, broadcast, realtimeFor } from "../lib/realtime";

const realFetch = globalThis.fetch;
const vars = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY"] as const;
const setEnv = () => {
  process.env.SUPABASE_URL = "https://x.supabase.co/";
  process.env.SUPABASE_SECRET_KEY = "sb_secret_abc";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_xyz";
};
afterEach(() => {
  for (const v of vars) delete process.env[v];
  globalThis.fetch = realFetch;
});

test("without Supabase there is nothing to listen to and broadcasting does nothing", async () => {
  let called = false;
  globalThis.fetch = (async () => ((called = true), new Response(null))) as unknown as typeof fetch;
  expect(realtimeFor("wake")).toBeNull();
  await broadcast("wake", "wake", { wake: 1 });
  expect(called).toBe(false);
});

test("listeners get the publishable key and a topic derived from the secret, never the secret", () => {
  setEnv();
  const info = realtimeFor("wake")!;
  expect(info).toMatchObject({ url: "https://x.supabase.co", key: "sb_publishable_xyz" });
  expect(info.topic).toMatch(/^sf-[0-9a-f]{40}$/);
  expect(JSON.stringify(info)).not.toContain("sb_secret");
  expect(realtimeFor("wake")!.topic).toBe(info.topic);
  expect(realtimeFor(activityChannel("me/app#1", 1))!.topic).not.toBe(info.topic);
});

test("a broadcast goes to Realtime's REST endpoint with the secret key, on the listeners' topic", async () => {
  setEnv();
  let seen: { url: string; headers: Record<string, string>; body: { messages: { topic: string; event: string; payload: unknown; private: boolean }[] } } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;
  await broadcast(activityChannel("me/app#1", 2), "lines", { lines: [] });
  expect(seen!.url).toBe("https://x.supabase.co/realtime/v1/api/broadcast");
  expect(seen!.headers.apikey).toBe("sb_secret_abc");
  expect(seen!.headers.authorization).toBeUndefined();
  expect(seen!.body.messages).toEqual([{ topic: realtimeFor(activityChannel("me/app#1", 2))!.topic, event: "lines", payload: { lines: [] }, private: false }]);
});

test("a failed broadcast never throws: listeners still poll", async () => {
  setEnv();
  globalThis.fetch = (async () => new Response("down", { status: 500 })) as unknown as typeof fetch;
  await broadcast("wake", "wake", { wake: 1 });
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  await broadcast("wake", "wake", { wake: 1 });
});
