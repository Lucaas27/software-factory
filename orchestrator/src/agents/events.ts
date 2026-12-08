import type { Evidence, Report } from "../mcp/report";

/** What a run's output stream tells the orchestrator, whichever harness produced it. */
export type AgentEvent =
  | { kind: "session"; sessionId: string; model: string | null; effort?: string | null }
  | { kind: "report"; report: Report; raw: unknown }
  | { kind: "bad-report"; error: string }
  /** The agent called the factory's `verify` tool. */
  | { kind: "verify-call"; id: string }
  /** A tool result carrying evidence; it counts only if its id is a `verify` call. */
  | { kind: "evidence"; toolUseId: string; evidence: Evidence }
  | { kind: "agent"; id: string; parentId: string | null; label: string; model: string | null; state: "running" | "done" }
  /**
   * One run's tokens and its API-equivalent cost. `sessionCostUsd` is what Claude reported, which on a
   * resumed session covers the earlier runs too; `costUsd` is this run's part of it.
   */
  | { kind: "usage"; inputTokens: number; outputTokens: number; cachedInputTokens: number; costUsd: number; sessionCostUsd?: number; sessionId?: string | null }
  | { kind: "result"; ok: boolean; sessionId: string | null; error: string | null }
  /** The Claude plan's usage limit stopped the run; `resetsAt` (ISO) when known. */
  | { kind: "limited"; resetsAt: string | null }
  /** A plan usage snapshot from the run's output: which window, how much is used (when told) and when it resets. */
  | { kind: "quota"; window: "five_hour" | "seven_day"; usedPct: number | null; resetsAt: string | null; status: string }
  /** One line of what the agent is doing, for the panel's live view: something it said or a tool it ran. */
  | { kind: "activity"; text: string; tool: string | null; nested: boolean };
