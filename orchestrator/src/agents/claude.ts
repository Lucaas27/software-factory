import { maskSecrets } from "../secrets";
import { CLAUDE_AGENT_SETTINGS } from "@factory/shared";
import { EVIDENCE_MARKER, QUALIFIED_REPORT_TOOL, QUALIFIED_VERIFY_TOOL, evidenceSchema, reportSchema } from "../mcp/report";
import type { AgentEvent } from "./events";

// Claude Code driven through its CLI in print mode with stream-json output. A new run starts with
// the prompt; a resumed run continues the same session with the message.

/**
 * Keeps the owner's personal Claude setup out of factory runs: only the MCP servers in the run's
 * own config (the factory's, plus the few it copies over), and no user-level settings, so none of
 * their plugins, subagents, hooks or CLAUDE.md. Each of those added context that every turn re-read.
 */
export const ISOLATION_ARGS = ["--strict-mcp-config", "--setting-sources", "project,local"] as const;

/**
 * `--effort <level>` for a model that takes one. Haiku has no effort setting, and a job from before
 * efforts existed has no level; neither gets the flag.
 */
export const effortArgs = (model: string, effort: string | undefined): string[] => (effort && !/haiku/i.test(model) ? ["--effort", effort] : []);

export function claudeArgs(opts: { model: string; effort?: string; prompt: string; resume?: string | null; mcpConfig: string; appendSystemPrompt?: string }): string[] {
  return [
    "-p",
    opts.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    opts.model,
    ...effortArgs(opts.model, opts.effort),
    "--permission-mode",
    "bypassPermissions",
    "--settings",
    JSON.stringify(CLAUDE_AGENT_SETTINGS),
    "--mcp-config",
    opts.mcpConfig,
    ...ISOLATION_ARGS,
    ...(opts.appendSystemPrompt ? ["--append-system-prompt", opts.appendSystemPrompt] : []),
    ...(opts.resume ? ["--resume", opts.resume] : []),
  ];
}

const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

type Block = { type: string; id?: string; name?: string; input?: Record<string, unknown> };
type Line = {
  type?: string;
  subtype?: string;
  session_id?: string;
  model?: string;
  parent_tool_use_id?: string | null;
  message?: { model?: string; content?: Block[] | string };
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  usage?: Tokens;
  modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }>;
  rate_limit_info?: {
    status?: string;
    resetsAt?: number;
    isUsingOverage?: boolean;
    rateLimitType?: string;
    utilization?: number;
    /** Every window at once; Claude Code 2.1 sends these, with the top-level fields naming only the tightest. */
    unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string }>;
  };
  api_error_status?: number;
};

type Tokens = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

// Claude's list prices relative to fresh input: cache writes (1-hour) 2x, cache reads ~0.1x,
// output 5x. Only the ratio matters, to split a session's cost between its runs.
const weigh = (t: { input: number; write: number; read: number; output: number }) => t.input + 2 * t.write + 0.1 * t.read + 5 * t.output;

/**
 * The share of `total_cost_usd` this run spent. On a resumed session Claude Code reports the whole
 * session's cost (and per-model tokens) so far, while `usage` holds this run's tokens only: adding
 * each run's total counted earlier runs again. 1 when the result covers this run alone.
 */
export function runShare(usage: Tokens | undefined, modelUsage: Line["modelUsage"]): number {
  if (!usage || !modelUsage) return 1;
  const run = weigh({ input: usage.input_tokens ?? 0, write: usage.cache_creation_input_tokens ?? 0, read: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 });
  let session = 0;
  for (const m of Object.values(modelUsage)) session += weigh({ input: m.inputTokens ?? 0, write: m.cacheCreationInputTokens ?? 0, read: m.cacheReadInputTokens ?? 0, output: m.outputTokens ?? 0 });
  // Subagents can put a little more in modelUsage than in usage; only a clear gap means earlier runs.
  if (!(run > 0) || session <= run * 1.05) return 1;
  return run / session;
}

/** Wording Claude Code uses when a plan's usage limit ends a run. */
export const LIMIT_TEXT = /usage limit|limit reached|hit your limit|rate.?limit|out of (extra )?usage|resets? (at|in) /i;

/** When a limit-hit answer says it resets: the epoch some versions append ("…reached|1733670000"). */
export function resetFromText(text: string): string | null {
  const m = /\|(\d{10})\b/.exec(text);
  return m ? new Date(Number(m[1]) * 1000).toISOString() : null;
}

/** Turns one stream-json line into the events it carries. Unknown lines carry none. */
export function parseClaudeLine(text: string, ctx: { effort?: string | null } = {}): AgentEvent[] {
  let line: Line;
  try {
    line = JSON.parse(text) as Line;
  } catch {
    return [];
  }
  const events: AgentEvent[] = [];
  if (line.type === "system" && line.subtype === "init" && line.session_id) events.push({ kind: "session", sessionId: line.session_id, model: line.model ?? null, ...(ctx.effort ? { effort: ctx.effort } : {}) });
  if (line.type === "assistant" && Array.isArray(line.message?.content)) {
    for (const block of line.message.content as (Block & { text?: string })[]) {
      const live = activityOf(block, Boolean(line.parent_tool_use_id));
      if (block.type !== "tool_use") {
        if (live) events.push(live);
        continue;
      }
      if (block.name === QUALIFIED_REPORT_TOOL) {
        const parsed = reportSchema.safeParse(block.input);
        events.push(parsed.success ? { kind: "report", report: parsed.data, raw: block.input } : { kind: "bad-report", error: parsed.error.issues.map((i) => i.message).join("; ") });
      } else if (block.name === QUALIFIED_VERIFY_TOOL && block.id) {
        events.push({ kind: "verify-call", id: block.id });
      } else if (block.name && SUBAGENT_TOOLS.has(block.name) && block.id) {
        const input = block.input ?? {};
        events.push({
          kind: "agent",
          id: block.id,
          parentId: line.parent_tool_use_id ?? null,
          label: String(input.description ?? input.subagent_type ?? "subagent").slice(0, 80),
          model: typeof input.model === "string" ? input.model : null,
          state: "running",
        });
      }
      if (live) events.push(live);
    }
  }
  if (line.type === "user" && Array.isArray(line.message?.content)) {
    for (const block of line.message.content as (Block & { tool_use_id?: string; content?: unknown })[]) {
      if (block.type !== "tool_result" || !block.tool_use_id) continue;
      events.push({ kind: "agent", id: block.tool_use_id, parentId: null, label: "", model: null, state: "done" });
      const evidence = evidenceIn(block.content);
      if (evidence) events.push({ kind: "evidence", toolUseId: block.tool_use_id, evidence });
    }
  }
  // Every snapshot of the 5-hour or weekly window feeds the usage view; utilization is a fraction.
  const info = line.type === "rate_limit_event" ? line.rate_limit_info : undefined;
  if (info) {
    const windows = { ...(info.rateLimitType ? { [info.rateLimitType]: { utilization: info.utilization, resetsAt: info.resetsAt, status: info.status } } : {}), ...info.unifiedWindows };
    for (const window of ["five_hour", "seven_day"] as const) {
      const w = windows[window];
      if (!w) continue;
      const used = typeof w.utilization === "number" ? Math.round(Math.min(1, Math.max(0, w.utilization)) * 1000) / 10 : null;
      const at = w.resetsAt;
      const resetsAt = typeof at === "number" ? new Date(at > 1e12 ? at : at * 1000).toISOString() : null;
      events.push({ kind: "quota", window, usedPct: used, resetsAt, status: w.status ?? info.status ?? "allowed" });
    }
  }
  // A rejected quota snapshot (not covered by extra usage) means the run is about to stop on the limit.
  if (line.type === "rate_limit_event" && line.rate_limit_info?.status === "rejected" && !line.rate_limit_info.isUsingOverage) {
    const at = line.rate_limit_info.resetsAt;
    events.push({ kind: "limited", resetsAt: at ? new Date(at * 1000).toISOString() : null });
  }
  if (line.type === "result" && line.is_error && (line.api_error_status === 429 || LIMIT_TEXT.test(String(line.result ?? "")))) {
    events.push({ kind: "limited", resetsAt: resetFromText(String(line.result ?? "")) });
  }
  if (line.type === "result") {
    const u = line.usage ?? {};
    const sessionCostUsd = line.total_cost_usd ?? 0;
    events.push({
      kind: "usage",
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
      cachedInputTokens: u.cache_read_input_tokens ?? 0,
      costUsd: sessionCostUsd * runShare(line.usage, line.modelUsage),
      sessionCostUsd,
      sessionId: line.session_id ?? null,
    });
    events.push({ kind: "result", ok: !line.is_error, sessionId: line.session_id ?? null, error: line.is_error ? String(line.result ?? line.subtype ?? "error").slice(0, 500) : null });
  }
  return events;
}

const ACTIVITY_MAX = 240;
// Tokens that could show up in a command line; the live view never shows them.
const SECRET = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|x-access-token:[^@\s]+)/g;

export const redact = (text: string) => maskSecrets(text.replace(SECRET, "[redacted]"));
export const clip = (text: string) => {
  const one = redact(text).replace(/\s+/g, " ").trim();
  return one.length > ACTIVITY_MAX ? `${one.slice(0, ACTIVITY_MAX - 1)}…` : one;
};

/** A short line for the live view: what the agent said, or which tool it ran on what. */
function activityOf(block: Block & { text?: string }, nested: boolean): AgentEvent | null {
  if (block.type === "text" && block.text?.trim()) return { kind: "activity", text: clip(block.text), tool: null, nested };
  if (block.type !== "tool_use" || !block.name) return null;
  const input = block.input ?? {};
  const pick = (...keys: string[]) => keys.map((k) => input[k]).find((v) => typeof v === "string") as string | undefined;
  const name = block.name.replace(/^mcp__.+?__/, "");
  const target = pick("command", "file_path", "path", "pattern", "url", "query", "description", "stage") ?? "";
  return { kind: "activity", text: clip(target), tool: name, nested };
}

/** The evidence line of a `verify` result, from a tool_result's string or text blocks. */
function evidenceIn(content: unknown): import("../mcp/report").Evidence | null {
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => (c && typeof c === "object" && "text" in c ? String(c.text) : "")).join("\n") : "";
  const line = text.split("\n").findLast((l) => l.startsWith(EVIDENCE_MARKER));
  if (!line) return null;
  try {
    const parsed = evidenceSchema.safeParse(JSON.parse(line.slice(EVIDENCE_MARKER.length)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
