import { EVIDENCE_MARKER, MCP_SERVER_NAME, REPORT_TOOL, VERIFY_TOOL, evidenceSchema, reportSchema } from "../mcp/report";
import { LIMIT_TEXT, clip } from "./claude";
import type { AgentEvent } from "./events";

// Codex driven through `codex exec --json` (JSON Lines on stdout). A new run starts with the
// prompt; a resumed run is `codex exec resume <thread id>` with the message. The login is the
// owner's own (`codex login`, ChatGPT account); the factory stores no credential. For a run in a
// Box the orchestrator copies the login file in for the run's duration (see executors/codex-auth.ts).

/** The Codex thread id is the session id the loop resumes. */
export type CodexRun = { model: string; effort?: string; prompt: string; resume?: string | null; mcpServer: { command: string[]; env: Record<string, string>; /** Names of the run's env vars the MCP server also gets: Codex hands servers only a short allow-list otherwise, and `verify` runs the repo's checks. */ forwardEnv?: string[] }; playbook?: string };

const toml = (value: unknown) => JSON.stringify(value);

/** Env vars a Codex run's MCP server doesn't inherit: the harnesses' own credentials. */
export const CODEX_WITHHELD = /^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|CODEX_API_KEY|OPENAI_API_KEY)$/;

/** The message a run starts with. The playbook rides with the first message: it stays in the session, so a resume needn't repeat it. */
export const codexPrompt = (opts: Pick<CodexRun, "prompt" | "resume" | "playbook">) => (!opts.resume && opts.playbook ? `<factory-playbook>\n${opts.playbook}\n</factory-playbook>\n\n${opts.prompt}` : opts.prompt);

/**
 * Arguments for one Codex run. Runs are kept apart from the owner's personal setup
 * (`--ignore-user-config`, `--ignore-rules`: no user config.toml, MCP servers or rules; the login
 * still comes from CODEX_HOME) and get the factory's MCP server through `-c` overrides. The
 * sandbox is off because the worktree on this machine is the sandbox, as with Claude's
 * bypassPermissions. Codex's own commit and PR attribution is turned off.
 */
export function codexArgs(opts: CodexRun): string[] {
  const [command, ...args] = opts.mcpServer.command;
  const server = `mcp_servers.${MCP_SERVER_NAME}`;
  const overrides = [
    `${server}.command=${toml(command)}`,
    `${server}.args=${toml(args)}`,
    // TOML inline table of the env the MCP server needs; JSON strings are valid TOML strings.
    `${server}.env={${Object.entries(opts.mcpServer.env).map(([k, v]) => `${k}=${toml(v)}`).join(",")}}`,
    // verify runs the repo's whole check suite, which can take a while.
    ...(opts.mcpServer.forwardEnv?.length ? [`${server}.env_vars=${toml(opts.mcpServer.forwardEnv)}`] : []),
    `${server}.tool_timeout_sec=1800`,
    `${server}.startup_timeout_sec=60`,
    `${server}.required=true`,
    ...(opts.effort ? [`model_reasoning_effort=${toml(opts.effort)}`] : []),
    // Codex 0.175 rejects `commit_attribution` as a -c key; git_attribution still turns the trailer off.
    "features.git_attribution=false",
  ].flatMap((c) => ["-c", c]);
  const prompt = codexPrompt(opts);
  const common = ["--json", "--model", opts.model, "--dangerously-bypass-approvals-and-sandbox", "--skip-git-repo-check", ...overrides];
  return opts.resume
    ? ["exec", "resume", opts.resume, "--ignore-user-config", "--ignore-rules", ...common, "--", prompt]
    : ["exec", "--ignore-user-config", "--ignore-rules", ...common, "--", prompt];
}

// API prices per 1M tokens (fresh input, cached input, output) of the models Codex offers with a
// ChatGPT sign-in. A subscription isn't billed by token; this is the API-equivalent value the
// panel shows for reference. A model not listed is priced like GPT-6.2 Sol.
const PRICES: Record<string, [number, number, number]> = {
  "gpt-6.2-sol": [2, 0.1, 10],
  "gpt-6.1-sol": [2, 0.1, 10],
  "gpt-6.2-astra": [8, 0.4, 40],
  "gpt-6-astra": [10, 1, 50],
};
const DEFAULT_PRICE: [number, number, number] = [2, 0.1, 10];

export function codexCostUsd(model: string | null, tokens: { input: number; cachedInput: number; output: number }): number {
  const [input, cached, output] = (model && PRICES[model]) || DEFAULT_PRICE;
  // Codex's input_tokens include the cached ones.
  const fresh = Math.max(0, tokens.input - tokens.cachedInput);
  return (fresh * input + tokens.cachedInput * cached + tokens.output * output) / 1_000_000;
}

type Item = {
  id?: string;
  type?: string;
  text?: string;
  command?: string;
  status?: string;
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: { content?: unknown[] } | null;
  error?: { message?: string } | null;
  query?: string;
  changes?: { path?: string }[];
  message?: string;
};
type Line = {
  type?: string;
  thread_id?: string;
  item?: Item;
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number };
  error?: { message?: string };
  message?: string;
};

export type CodexContext = {
  /** The run's thread id, when `thread.started` was in an earlier read. */
  sessionId?: string | null;
  /** The model this run was started with, to price its usage. */
  model?: string | null;
  /** The effort this run was started with. */
  effort?: string | null;
};

/** When a limit message says it resets ("…try again at Dec 8th, 2026 3:00 PM."), as an ISO time. */
export function codexResetFromText(text: string): string | null {
  const m = /try again at ([^.\n]+?)(?:\.\s|\.?$)/i.exec(text);
  if (!m) return null;
  const at = Date.parse(m[1]!.replace(/(\d)(st|nd|rd|th)\b/g, "$1"));
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** Turns one `codex exec --json` line into the events it carries. Unknown lines carry none. */
export function parseCodexLine(text: string, ctx: CodexContext = {}): AgentEvent[] {
  let line: Line;
  try {
    line = JSON.parse(text) as Line;
  } catch {
    return [];
  }
  const events: AgentEvent[] = [];
  if (line.type === "thread.started" && line.thread_id) events.push({ kind: "session", sessionId: line.thread_id, model: ctx.model ?? null, ...(ctx.effort ? { effort: ctx.effort } : {}) });
  const item = line.item;
  if (item && (line.type === "item.started" || line.type === "item.completed")) {
    const done = line.type === "item.completed";
    if (item.type === "agent_message" && done && item.text?.trim()) events.push({ kind: "activity", text: clip(item.text), tool: null, nested: false });
    if (item.type === "command_execution" && !done && item.command) events.push({ kind: "activity", text: clip(item.command), tool: "Bash", nested: false });
    if (item.type === "file_change" && done && item.changes?.length) events.push({ kind: "activity", text: clip(item.changes.map((c) => c.path ?? "").join(", ")), tool: "Edit", nested: false });
    if (item.type === "web_search" && item.query) events.push({ kind: "activity", text: clip(item.query), tool: "WebSearch", nested: false });
    if (item.type === "mcp_tool_call" && item.server === MCP_SERVER_NAME && done && item.id) {
      if (item.tool === REPORT_TOOL && item.status !== "failed") {
        const parsed = reportSchema.safeParse(item.arguments);
        events.push(parsed.success ? { kind: "report", report: parsed.data, raw: item.arguments } : { kind: "bad-report", error: parsed.error.issues.map((i) => i.message).join("; ") });
      } else if (item.tool === VERIFY_TOOL) {
        events.push({ kind: "verify-call", id: item.id });
        const evidence = evidenceIn(item.result?.content);
        if (evidence) events.push({ kind: "evidence", toolUseId: item.id, evidence });
      }
    }
  }
  const message = line.type === "turn.failed" ? line.error?.message : line.type === "error" ? line.message : undefined;
  if (message !== undefined && LIMIT_TEXT.test(message)) events.push({ kind: "limited", resetsAt: codexResetFromText(message) });
  if (line.type === "turn.completed") {
    const u = line.usage ?? {};
    // The totals of the thread so far; the executor subtracts what earlier runs of it had.
    const input = u.input_tokens ?? 0;
    const cached = u.cached_input_tokens ?? 0;
    const output = (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0);
    const cost = codexCostUsd(ctx.model ?? null, { input, cachedInput: cached, output });
    events.push({ kind: "usage", inputTokens: Math.max(0, input - cached), outputTokens: output, cachedInputTokens: cached, costUsd: cost, sessionCostUsd: cost, sessionId: ctx.sessionId ?? null });
    events.push({ kind: "result", ok: true, sessionId: ctx.sessionId ?? null, error: null });
  }
  if (line.type === "turn.failed") events.push({ kind: "result", ok: false, sessionId: ctx.sessionId ?? null, error: String(message ?? "turn failed").slice(0, 500) });
  return events;
}

function evidenceIn(content: unknown): import("../mcp/report").Evidence | null {
  const text = Array.isArray(content) ? content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n") : "";
  const found = text.split("\n").findLast((l) => l.startsWith(EVIDENCE_MARKER));
  if (!found) return null;
  try {
    const parsed = evidenceSchema.safeParse(JSON.parse(found.slice(EVIDENCE_MARKER.length)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
