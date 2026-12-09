// Plan usage limits (the 5-hour and weekly windows) of the Claude and Codex subscriptions the
// agents run on. Read without spending tokens: Claude's from its usage endpoint with the machine's
// Claude token, or from the quota snapshots runs print; Codex's from the newest session log the
// Codex CLI keeps on this machine. Each machine reports what it sees with its heartbeat.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "./agents/events";
import type { HarnessLimits, LimitWindow, UsageLimits } from "./control";

export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const POLL_MS = 5 * 60_000;
/** Claude's usage endpoint is asked at most this often; every ask is a request to Anthropic. */
export const CLAUDE_READ_MS = 60 * 60_000;
const RATE_LIMITED_BACKOFF_MS = 20 * 60_000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Quota = Extract<AgentEvent, { kind: "quota" }>;

const pct = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null);
const iso = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v > 1e12 ? v : v * 1000).toISOString();
  if (typeof v === "string" && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString();
  return null;
};

function window(raw: unknown): LimitWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { utilization?: unknown; resets_at?: unknown };
  const usedPct = pct(r.utilization);
  return usedPct === null ? null : { usedPct, resetsAt: iso(r.resets_at) };
}

let claudeVersion: Promise<string> | null = null;
/** The installed Claude Code version (`claude --version` makes no request, so it costs no tokens). */
function installedClaudeVersion(): Promise<string> {
  claudeVersion ??= (async () => {
    try {
      const proc = Bun.spawn(["claude", "--version"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const out = await new Response(proc.stdout as ReadableStream).text();
      return /\d+\.\d+\.\d+/.exec(out)?.[0] ?? "2.1.204";
    } catch {
      return "2.1.204";
    }
  })();
  return claudeVersion;
}

export type ClaudePoll = { limits: HarnessLimits | null; status: number | null; retryAfterMs: number | null };

/** One read of Claude's usage endpoint, with the status when it refused (429 means back off). */
export async function pollClaudeUsage(token: string, now: Date, fetcher: Fetch = fetch): Promise<ClaudePoll> {
  try {
    // The endpoint answers a bare client's requests with a lasting 429; Claude Code's own User-Agent is what it expects.
    const res = await fetcher(CLAUDE_USAGE_URL, {
      headers: { authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", accept: "application/json", "user-agent": `claude-code/${await installedClaudeVersion()}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const secs = Number(res.headers.get("retry-after"));
      return { limits: null, status: res.status, retryAfterMs: Number.isFinite(secs) && secs > 0 ? secs * 1000 : null };
    }
    const body = (await res.json()) as { five_hour?: unknown; seven_day?: unknown };
    const fiveHour = window(body.five_hour);
    const weekly = window(body.seven_day);
    if (!fiveHour && !weekly) return { limits: null, status: 200, retryAfterMs: null };
    return { limits: { at: now.toISOString(), source: "usage endpoint", fiveHour, weekly }, status: 200, retryAfterMs: null };
  } catch {
    return { limits: null, status: null, retryAfterMs: null };
  }
}

/** Claude's windows from its usage endpoint. Null when the token can't read it (or anything fails). */
export async function claudeUsage(token: string, now: Date, fetcher: Fetch = fetch): Promise<HarnessLimits | null> {
  return (await pollClaudeUsage(token, now, fetcher)).limits;
}

/** The Codex CLI's session logs: $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl. */
export function codexSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
}

/** The newest few rollout files, walking the dated folders newest first. */
function newestRollouts(dir: string, want = 3): string[] {
  const out: string[] = [];
  const children = (d: string) => {
    try {
      return readdirSync(d).sort().reverse();
    } catch {
      return [];
    }
  };
  for (const y of children(dir)) {
    for (const m of children(join(dir, y))) {
      for (const d of children(join(dir, y, m))) {
        const day = join(dir, y, m, d);
        const files = children(day)
          .filter((f) => f.endsWith(".jsonl"))
          .map((f) => join(day, f))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
        out.push(...files);
        if (out.length >= want) return out.slice(0, want);
      }
    }
  }
  return out;
}

type CodexWindow = { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown; resets_in_seconds?: unknown };

/** Codex's windows from the last rate-limit snapshot in its newest session log, or null. */
export function codexUsage(dir = codexSessionsDir()): HarnessLimits | null {
  if (!existsSync(dir)) return null;
  for (const file of newestRollouts(dir)) {
    let lines: string[];
    try {
      lines = readFileSync(file, "utf8").trimEnd().split("\n");
    } catch {
      continue;
    }
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]!.includes("rate_limits")) continue;
      let line: { timestamp?: string; payload?: { type?: string; rate_limits?: { limit_id?: string; primary?: CodexWindow; secondary?: CodexWindow } } };
      try {
        line = JSON.parse(lines[i]!);
      } catch {
        continue;
      }
      const limits = line.payload?.type === "token_count" ? line.payload.rate_limits : undefined;
      if (!limits || (limits.limit_id && limits.limit_id !== "codex")) continue;
      const at = iso(line.timestamp) ?? new Date(statSync(file).mtimeMs).toISOString();
      let fiveHour: LimitWindow | null = null;
      let weekly: LimitWindow | null = null;
      for (const w of [limits.primary, limits.secondary]) {
        const usedPct = pct(w?.used_percent);
        if (!w || usedPct === null) continue;
        const resetsAt = iso(w.resets_at) ?? (typeof w.resets_in_seconds === "number" ? new Date(Date.parse(at) + w.resets_in_seconds * 1000).toISOString() : null);
        const minutes = typeof w.window_minutes === "number" ? w.window_minutes : null;
        if (minutes !== null && minutes <= 300) fiveHour = { usedPct, resetsAt };
        else weekly = { usedPct, resetsAt };
      }
      if (fiveHour || weekly) return { at, source: "Codex session log", fiveHour, weekly };
    }
  }
  return null;
}

type RpcProc = { stdin: { write(data: string): unknown; end(): unknown }; stdout: ReadableStream<Uint8Array>; kill(): unknown };
export type SpawnCodex = () => RpcProc;

const defaultSpawnCodex: SpawnCodex = () =>
  Bun.spawn(["codex", "app-server"], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: process.env }) as unknown as RpcProc;

/** The windows in an `account/rateLimits/read` answer, whichever field spelling the CLI version uses. */
export function codexWindowsFromRpc(result: unknown, now: Date): HarnessLimits | null {
  const r = result as { rateLimits?: unknown; rate_limits?: unknown; rateLimitsByLimitId?: Record<string, unknown>; rate_limits_by_limit_id?: Record<string, unknown> } | null;
  const byId = r?.rateLimitsByLimitId ?? r?.rate_limits_by_limit_id;
  const snap = (byId?.codex ?? r?.rateLimits ?? r?.rate_limits) as { primary?: Record<string, unknown>; secondary?: Record<string, unknown>; limitId?: string; limit_id?: string } | undefined;
  if (!snap || ((snap.limitId ?? snap.limit_id) && (snap.limitId ?? snap.limit_id) !== "codex")) return null;
  let fiveHour: LimitWindow | null = null;
  let weekly: LimitWindow | null = null;
  for (const w of [snap.primary, snap.secondary]) {
    if (!w) continue;
    const usedPct = pct(w.usedPercent ?? w.used_percent);
    if (usedPct === null) continue;
    const resetsAt = iso(w.resetsAt ?? w.resets_at);
    const minutes = Number(w.windowDurationMins ?? w.window_duration_mins ?? w.windowMinutes ?? w.window_minutes);
    const entry = { usedPct, resetsAt };
    if (Number.isFinite(minutes) && minutes > 0 && minutes <= 300) fiveHour = entry;
    else weekly = entry;
  }
  return fiveHour || weekly ? { at: now.toISOString(), source: "Codex CLI", fiveHour, weekly } : null;
}

/**
 * Asks the Codex CLI itself for the plan's current windows (`codex app-server`, JSON lines on stdio).
 * Spends no tokens. Null when the CLI is missing, not logged in with ChatGPT, or too slow.
 */
export async function codexLiveUsage(now: Date, spawn: SpawnCodex = defaultSpawnCodex, timeoutMs = 8000): Promise<HarnessLimits | null> {
  let proc: RpcProc;
  try {
    proc = spawn();
  } catch {
    return null;
  }
  const send = (m: unknown) => proc.stdin.write(`${JSON.stringify(m)}\n`);
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  try {
    send({ method: "initialize", id: 0, params: { clientInfo: { name: "software-factory", title: "Software Factory", version: "1" } } });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let asked = false;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg: { id?: number; result?: unknown; error?: unknown };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 0 && !asked) {
          asked = true;
          send({ method: "initialized", params: {} });
          send({ method: "account/rateLimits/read", id: 1 });
        } else if (msg.id === 1) {
          return msg.error ? null : codexWindowsFromRpc(msg.result, now);
        }
      }
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    try {
      proc.stdin.end();
    } catch {}
    proc.kill();
  }
}

/** A window whose reset has passed starts again from nothing. */
function current(w: LimitWindow | null, now: number): LimitWindow | null {
  if (!w) return null;
  return w.resetsAt && Date.parse(w.resetsAt) <= now ? { usedPct: 0, resetsAt: null } : w;
}

function fresh(h: HarnessLimits | null, now: Date): HarnessLimits | null {
  if (!h) return null;
  return { ...h, fiveHour: current(h.fiveHour, now.getTime()), weekly: current(h.weekly, now.getTime()) };
}

/**
 * The access token of this machine's own Claude login (`claude` signed in here), from
 * ~/.claude/.credentials.json. Null when there is none or it can't be read. The usage endpoint
 * refuses the inference-only token from `claude setup-token`, so the full login is asked first.
 * The token is never logged.
 */
export function claudeLoginToken(file: string = join(homedir(), ".claude", ".credentials.json")): string | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { claudeAiOauth?: { accessToken?: unknown } };
    const token = parsed.claudeAiOauth?.accessToken;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

/** Keeps this machine's latest view of both plans; the heartbeat carries `snapshot()`. */
export class UsageTracker {
  private claude: HarnessLimits | null = null;
  private codex: HarnessLimits | null = null;
  private polledAt = -Infinity;
  private claudeReadAt = -Infinity;
  private claudeBackoffUntil = -Infinity;
  /** Why Claude has no fresh reading, in words, while its endpoint refuses us. */
  claudeNote: string | null = null;

  constructor(
    private readonly opts: {
      claudeToken: () => string | undefined;
      fetcher?: Fetch;
      codexDir?: string;
      now?: () => Date;
      spawnCodex?: SpawnCodex;
      /** Logs each read of Claude's usage endpoint: its status and retry-after, when it gave one. */
      log?: (event: string, fields: Record<string, unknown>) => void;
    },
  ) {}

  private now() {
    return this.opts.now?.() ?? new Date();
  }

  /** Quota snapshots from a run's output: used when the usage endpoint can't be read. */
  observe(events: readonly AgentEvent[]) {
    const quotas = events.filter((e): e is Quota => e.kind === "quota");
    if (!quotas.length) return;
    const now = this.now();
    // The endpoint's figures are exact; a run's snapshot only fills in while they're missing or old.
    if (this.claude && this.claude.source !== "agent runs" && Date.parse(this.claude.at) > now.getTime() - CLAUDE_READ_MS) return;
    const at = now.toISOString();
    const base: HarnessLimits = this.claude?.source === "agent runs" ? { ...this.claude } : { at, source: "agent runs", fiveHour: null, weekly: null };
    for (const q of quotas) {
      const prev = q.window === "five_hour" ? base.fiveHour : base.weekly;
      // A snapshot without a figure says nothing about how full the window is: never show it as empty.
      const usedPct = q.usedPct ?? (q.status === "rejected" ? 100 : prev?.usedPct);
      if (usedPct === undefined) continue;
      const w = { usedPct, resetsAt: q.resetsAt ?? prev?.resetsAt ?? null };
      if (q.window === "five_hour") base.fiveHour = w;
      else base.weekly = w;
    }
    this.claude = { ...base, at };
  }

  /**
   * Refreshes Codex's reading at most every five minutes. Claude's usage endpoint is asked at most
   * once an hour, and never during a 429 wait, so the endpoint is not asked more than it allows.
   * `force` (Refresh now) skips the five-minute wait for Codex only.
   */
  async refresh(force = false): Promise<void> {
    const now = this.now();
    if (!force && now.getTime() - this.polledAt < POLL_MS) return;
    this.polledAt = now.getTime();
    const token = this.opts.claudeToken();
    if (token && now.getTime() >= this.claudeBackoffUntil && now.getTime() - this.claudeReadAt >= CLAUDE_READ_MS) {
      this.claudeReadAt = now.getTime();
      const poll = await pollClaudeUsage(token, now, this.opts.fetcher);
      this.opts.log?.("usage:read", { plan: "claude", ok: poll.limits !== null, status: poll.status, retryAfterSec: poll.retryAfterMs === null ? null : Math.round(poll.retryAfterMs / 1000) });
      if (poll.limits) {
        this.claude = poll.limits;
        this.claudeNote = null;
      } else if (poll.status === 429 || poll.status === 403) {
        this.claudeBackoffUntil = now.getTime() + Math.max(poll.retryAfterMs ?? 0, RATE_LIMITED_BACKOFF_MS);
        this.claudeNote =
          poll.status === 429
            ? "Claude plan usage unavailable: the usage endpoint is rate limiting this machine. It will try again later."
            : "Claude plan usage unavailable: the usage endpoint refused this machine's Claude login (HTTP 403). A setup-token can't read usage; sign this machine in to Claude with its full login, then it reads usage on its own.";
      }
    }
    const live = await codexLiveUsage(now, this.opts.spawnCodex).catch(() => null);
    this.codex = live ?? codexUsage(this.opts.codexDir) ?? this.codex;
  }

  snapshot(): UsageLimits | null {
    const now = this.now();
    const claude = fresh(this.claude, now);
    const codex = fresh(this.codex, now);
    return claude || codex ? { claude, codex, ...(this.claudeNote ? { claudeNote: this.claudeNote } : {}) } : null;
  }
}
