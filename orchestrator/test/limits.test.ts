import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClaudeLine } from "../src/agents/claude";
import { CLAUDE_READ_MS, CLAUDE_USAGE_URL, claudeUsage, codexUsage, UsageTracker } from "../src/limits";

const now = new Date("2026-12-07T20:00:00Z");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("Claude's rate limit snapshots become quota events with a percentage", () => {
  const events = parseClaudeLine(
    JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.834, resetsAt: 1796700000 } }),
  );
  expect(events).toEqual([{ kind: "quota", window: "seven_day", usedPct: 83.4, resetsAt: new Date(1796700000 * 1000).toISOString(), status: "allowed_warning" }]);
  expect(parseClaudeLine(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "overage" } }))).toEqual([]);
});

test("Claude Code 2.1 snapshots carry both windows under unifiedWindows", () => {
  // As Claude Code 2.1.337 writes it: the top level names the 5-hour window but has no utilization.
  const line = {
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      resetsAt: 1796690400,
      rateLimitType: "five_hour",
      overageStatus: "rejected",
      isUsingOverage: false,
      unifiedWindows: { five_hour: { utilization: 0.34, resetsAt: 1796690400, status: "allowed" }, seven_day: { utilization: 0.37, resetsAt: 1796896800, status: "allowed" } },
    },
  };
  expect(parseClaudeLine(JSON.stringify(line))).toEqual([
    { kind: "quota", window: "five_hour", usedPct: 34, resetsAt: new Date(1796690400 * 1000).toISOString(), status: "allowed" },
    { kind: "quota", window: "seven_day", usedPct: 37, resetsAt: new Date(1796896800 * 1000).toISOString(), status: "allowed" },
  ]);
});

test("the usage endpoint gives both Claude windows; a refused token gives nothing", async () => {
  let seen: { url: string; auth: string | null } | null = null;
  const ok = async (url: string, init: RequestInit) => {
    seen = { url, auth: new Headers(init.headers).get("authorization") };
    return json({ five_hour: { utilization: 42, resets_at: "2026-12-07T22:00:00+00:00" }, seven_day: { utilization: 71.5, resets_at: "2026-12-10T08:00:00Z" } });
  };
  const limits = await claudeUsage("tok", now, ok);
  expect(seen!).toEqual({ url: CLAUDE_USAGE_URL, auth: "Bearer tok" });
  expect(limits).toEqual({
    at: now.toISOString(),
    source: "usage endpoint",
    fiveHour: { usedPct: 42, resetsAt: "2026-12-07T22:00:00.000Z" },
    weekly: { usedPct: 71.5, resetsAt: "2026-12-10T08:00:00.000Z" },
  });
  expect(await claudeUsage("tok", now, async () => json({ error: "scope" }, 403))).toBeNull();
  expect(await claudeUsage("tok", now, async () => Promise.reject(new Error("offline")))).toBeNull();
});

test("Codex's windows come from the newest session log's last rate limit snapshot", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-"));
  const day = (d: string) => {
    const p = join(dir, "2026", "12", d);
    mkdirSync(p, { recursive: true });
    return p;
  };
  const snap = (primary: number, secondary: number) =>
    JSON.stringify({
      timestamp: "2026-12-07T19:30:00Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        rate_limits: { primary: { used_percent: primary, window_minutes: 300, resets_at: 1796680000 }, secondary: { used_percent: secondary, window_minutes: 10080, resets_at: 1797000000 } },
      },
    });
  writeFileSync(join(day("06"), "rollout-old.jsonl"), snap(90, 90) + "\n");
  writeFileSync(join(day("07"), "rollout-new.jsonl"), [snap(10, 20), JSON.stringify({ type: "event_msg", payload: { type: "agent_message" } }), snap(12, 21)].join("\n") + "\n");
  expect(codexUsage(dir)).toEqual({
    at: "2026-12-07T19:30:00.000Z",
    source: "Codex session log",
    fiveHour: { usedPct: 12, resetsAt: new Date(1796680000 * 1000).toISOString() },
    weekly: { usedPct: 21, resetsAt: new Date(1797000000 * 1000).toISOString() },
  });
  expect(codexUsage(join(dir, "missing"))).toBeNull();
});

test("the tracker asks Claude's endpoint at most once an hour and falls back to run snapshots", async () => {
  let clock = now.getTime();
  let calls = 0;
  const tracker = new UsageTracker({
    claudeToken: () => "tok",
    codexDir: "/nonexistent",
    // Never the real Codex CLI: on a machine that has it, the live reading would fill the snapshot.
    spawnCodex: () => {
      throw new Error("no codex in tests");
    },
    now: () => new Date(clock),
    fetcher: async () => {
      calls++;
      return json({}, 403);
    },
  });
  await tracker.refresh();
  await tracker.refresh(true);
  expect(calls).toBe(1);
  expect(tracker.snapshot()).toBeNull();
  clock += CLAUDE_READ_MS - 1;
  await tracker.refresh(true);
  expect(calls).toBe(1);
  clock += 1;
  await tracker.refresh(true);
  expect(calls).toBe(2);

  tracker.observe([{ kind: "quota", window: "five_hour", usedPct: 55, resetsAt: new Date(clock + 3600_000).toISOString(), status: "allowed" }]);
  tracker.observe([{ kind: "quota", window: "seven_day", usedPct: null, resetsAt: null, status: "rejected" }]);
  const snap = tracker.snapshot()!;
  expect(snap.codex).toBeNull();
  expect(snap.claude!.source).toBe("agent runs");
  expect(snap.claude!.fiveHour!.usedPct).toBe(55);
  expect(snap.claude!.weekly!.usedPct).toBe(100);

  // A snapshot with no figure leaves the window as it was, instead of reading it as empty.
  tracker.observe([{ kind: "quota", window: "five_hour", usedPct: null, resetsAt: null, status: "allowed" }]);
  expect(tracker.snapshot()!.claude!.fiveHour!.usedPct).toBe(55);

  // Past its reset, a window reads as empty again.
  clock += 2 * 3600_000;
  expect(tracker.snapshot()!.claude!.fiveHour).toEqual({ usedPct: 0, resetsAt: null });
});

import { codexLiveUsage, codexWindowsFromRpc, type SpawnCodex } from "../src/limits";

const fakeCodex = (answer: unknown): SpawnCodex => () => {
  const enc = new TextEncoder();
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const stdout = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
  return {
    stdout,
    stdin: {
      write(data: string) {
        const m = JSON.parse(data) as { id?: number; method: string };
        if (m.method === "initialize") ctl.enqueue(enc.encode(`${JSON.stringify({ id: 0, result: {} })}\n`));
        if (m.method === "account/rateLimits/read") ctl.enqueue(enc.encode(`${JSON.stringify({ id: 1, result: answer })}\n`));
      },
      end() {},
    },
    kill() {},
  };
};

const rpc = { rateLimits: { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1796700000 }, secondary: { usedPercent: 10.5, windowDurationMins: 10080, resetsAt: 1797100000 } } };

test("the Codex CLI's own answer gives both windows, with no run needed", async () => {
  const limits = await codexLiveUsage(now, fakeCodex(rpc));
  expect(limits).toEqual({
    at: now.toISOString(),
    source: "Codex CLI",
    fiveHour: { usedPct: 42, resetsAt: new Date(1796700000 * 1000).toISOString() },
    weekly: { usedPct: 10.5, resetsAt: new Date(1797100000 * 1000).toISOString() },
  });
  expect(codexWindowsFromRpc({ rateLimitsByLimitId: { codex: rpc.rateLimits } }, now)?.fiveHour?.usedPct).toBe(42);
  expect(codexWindowsFromRpc({ rateLimits: { limitId: "other", primary: { usedPercent: 1 } } }, now)).toBeNull();
});

test("a missing Codex CLI is just no live reading", async () => {
  expect(await codexLiveUsage(now, () => { throw new Error("not found"); })).toBeNull();
});

test("a 429 from Claude's endpoint is not asked again during its wait, and each read is logged", async () => {
  let calls = 0;
  let clock = now;
  const logged: Record<string, unknown>[] = [];
  const tracker = new UsageTracker({
    claudeToken: () => "tok",
    fetcher: async () => (calls++, new Response(JSON.stringify({ error: "rate_limit_error" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "2080" } })),
    codexDir: join(tmpdir(), "no-codex-here"),
    spawnCodex: () => { throw new Error("none"); },
    now: () => clock,
    log: (event, fields) => logged.push({ event, ...fields }),
  });
  await tracker.refresh(true);
  await tracker.refresh(true);
  expect(calls).toBe(1);
  expect(tracker.snapshot()?.claudeNote ?? tracker.claudeNote).toContain("rate limiting");
  expect(logged).toEqual([{ event: "usage:read", plan: "claude", ok: false, status: 429, retryAfterSec: 2080 }]);
  // Past the 429 wait but not yet an hour since the last ask: still no request.
  clock = new Date(now.getTime() + 36 * 60_000);
  await tracker.refresh(true);
  expect(calls).toBe(1);
  // An hour after the last ask, the endpoint is asked again.
  clock = new Date(now.getTime() + CLAUDE_READ_MS);
  await tracker.refresh(true);
  expect(calls).toBe(2);
});

test("the usage request carries Claude Code's User-Agent", async () => {
  let ua: string | null = null;
  await claudeUsage("tok", now, async (_url, init) => {
    ua = new Headers(init.headers).get("user-agent");
    return json({}, 429);
  });
  expect(ua).toMatch(/^claude-code\/\d+\.\d+\.\d+/);
});

test("a 403 from Claude's endpoint says why, and is not asked again during its wait", async () => {
  let calls = 0;
  let clock = now;
  const tracker = new UsageTracker({
    claudeToken: () => "tok",
    fetcher: async () => (calls++, new Response("{}", { status: 403 })),
    codexDir: join(tmpdir(), "no-codex-here"),
    spawnCodex: () => { throw new Error("none"); },
    now: () => clock,
  });
  await tracker.refresh(true);
  await tracker.refresh(true);
  expect(calls).toBe(1);
  expect(tracker.snapshot()?.claudeNote ?? tracker.claudeNote).toContain("HTTP 403");
  clock = new Date(now.getTime() + 61 * 60_000);
  await tracker.refresh(true);
  expect(calls).toBe(2);
});
