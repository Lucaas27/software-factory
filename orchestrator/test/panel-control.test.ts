import { afterEach, expect, test } from "bun:test";
import { PanelControl } from "../src/panel-control";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function panel(handler: (method: string, body: unknown) => unknown) {
  const calls: { method: string; auth: string | null; body: unknown }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    expect(String(url)).toBe("https://panel.test/api/orchestrator/control");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, auth: new Headers(init.headers).get("authorization"), body });
    return new Response(JSON.stringify(handler(method, body)), { status: 200 });
  }) as typeof fetch;
  return calls;
}

test("settings come from the panel and are cached until a wake", async () => {
  const calls = panel(() => ({ settings: { maxInFlight: 2 } }));
  const c = new PanelControl("https://panel.test", "key");
  expect((await c.settings()).maxInFlight).toBe(2);
  expect((await c.settings()).repos).toEqual({});
  expect(calls).toHaveLength(1);
  expect(calls[0]!.auth).toBe("Bearer key");
  c.refresh();
  await c.settings();
  expect(calls).toHaveLength(2);
});

test("a won lease is held without asking again until half of it is left", async () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const calls = panel((_, body) => ({ won: true, until: new Date(now + 3 * 60_000).toISOString(), echo: body }));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.acquireLease("laptop", now)).toBe(true);
  expect(await c.acquireLease("laptop", now + 60_000)).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body).toEqual({ lease: "laptop" });
  await c.acquireLease("laptop", now + 100_000);
  expect(calls).toHaveLength(2);
});

test("a refused lease and a heartbeat go to the panel", async () => {
  const calls = panel((_, body) => ((body as { lease?: string }).lease ? { won: false, until: null } : { ok: true }));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.acquireLease("vps")).toBe(false);
  await c.beat({ name: "vps", placement: "host", at: "2026-12-07T12:00:00Z", inFlight: 0, maxInFlight: 1, load: null, version: "x" });
  expect(calls.map((x) => x.method)).toEqual(["POST", "POST"]);
});

test("a paused machine reads the flag with its settings and never asks for the lease", async () => {
  const calls = panel(() => ({ settings: {}, paused: true }));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.paused()).toBe(true);
  expect(await c.acquireLease("vps")).toBe(false);
  expect(calls.map((x) => x.method)).toEqual(["GET"]);
});

test("a panel that predates pausing means not paused, and a wake picks up a resume", async () => {
  let paused = true;
  panel(() => ({ settings: {}, paused }));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.paused()).toBe(true);
  paused = false;
  c.refresh();
  expect(await c.paused()).toBe(false);
  panel(() => ({ settings: {} }));
  c.refresh();
  expect(await c.paused()).toBe(false);
});

test("the orchestrator asks the panel to save spend history, and hears whether it saved", async () => {
  const calls = panel((_method, body) => (body && "spend" in (body as object) ? { ok: true, saved: true } : {}));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.recordSpend()).toBe(true);
  expect(calls[0]!.body).toEqual({ spend: true });
});

test("a pause saved after the last read stops the next tick, even with a lease held in memory", async () => {
  let paused = false;
  panel((method) => (method === "POST" ? { won: true, until: new Date(Date.now() + 60_000).toISOString() } : { settings: {}, paused }));
  const c = new PanelControl("https://panel.test", "key");
  expect(await c.paused()).toBe(false);
  expect(await c.acquireLease("mac")).toBe(true);
  paused = true;
  // No wake, no refresh: the next tick still reads the panel, so it sees the pause and takes no lease.
  expect(await c.paused()).toBe(true);
  expect(await c.acquireLease("mac")).toBe(false);
});
