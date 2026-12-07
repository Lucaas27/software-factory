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
};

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
    for (const block of line.message.content) {
      if (block.type !== "tool_use") continue;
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
