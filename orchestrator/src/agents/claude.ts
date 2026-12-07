import { CLAUDE_AGENT_SETTINGS } from "@factory/shared";
import { EVIDENCE_MARKER, QUALIFIED_REPORT_TOOL, QUALIFIED_VERIFY_TOOL, evidenceSchema, reportSchema } from "../mcp/report";
import type { AgentEvent } from "./events";

// Claude Code driven through its CLI in print mode with stream-json output. A new run starts with
// the prompt; a resumed run continues the same session with the message.

export function claudeArgs(opts: { model: string; prompt: string; resume?: string | null; mcpConfig: string; appendSystemPrompt?: string }): string[] {
  return [
    "-p",
    opts.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    opts.model,
    "--permission-mode",
    "bypassPermissions",
    "--settings",
    JSON.stringify(CLAUDE_AGENT_SETTINGS),
    "--mcp-config",
    opts.mcpConfig,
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
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  rate_limit_info?: { status?: string; resetsAt?: number; isUsingOverage?: boolean; rateLimitType?: string; utilization?: number };
  api_error_status?: number;
};

/** Wording Claude Code uses when a plan's usage limit ends a run. */
export const LIMIT_TEXT = /usage limit|limit reached|hit your limit|rate.?limit|out of (extra )?usage|resets? (at|in) /i;

/** When a limit-hit answer says it resets: the epoch some versions append ("…reached|1733670000"). */
export function resetFromText(text: string): string | null {
  const m = /\|(\d{10})\b/.exec(text);
  return m ? new Date(Number(m[1]) * 1000).toISOString() : null;
}

/** Turns one stream-json line into the events it carries. Unknown lines carry none. */
export function parseClaudeLine(text: string): AgentEvent[] {
  let line: Line;
  try {
    line = JSON.parse(text) as Line;
  } catch {
    return [];
  }
  const events: AgentEvent[] = [];
  if (line.type === "system" && line.subtype === "init" && line.session_id) events.push({ kind: "session", sessionId: line.session_id, model: line.model ?? null });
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
  if (info && (info.rateLimitType === "five_hour" || info.rateLimitType === "seven_day")) {
    const used = typeof info.utilization === "number" ? Math.round(Math.min(1, Math.max(0, info.utilization)) * 1000) / 10 : null;
    const at = info.resetsAt;
    const resetsAt = typeof at === "number" ? new Date(at > 1e12 ? at : at * 1000).toISOString() : null;
    events.push({ kind: "quota", window: info.rateLimitType, usedPct: used, resetsAt, status: info.status ?? "allowed" });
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
    events.push({
      kind: "usage",
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
      cachedInputTokens: u.cache_read_input_tokens ?? 0,
      costUsd: line.total_cost_usd ?? 0,
    });
    events.push({ kind: "result", ok: !line.is_error, sessionId: line.session_id ?? null, error: line.is_error ? String(line.result ?? line.subtype ?? "error").slice(0, 500) : null });
  }
  return events;
}

const ACTIVITY_MAX = 240;
// Tokens that could show up in a command line; the live view never shows them.
const SECRET = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|x-access-token:[^@\s]+)/g;

export const redact = (text: string) => text.replace(SECRET, "[redacted]");
const clip = (text: string) => {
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
