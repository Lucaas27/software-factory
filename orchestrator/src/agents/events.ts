import type { Report } from "../mcp/report";

/** What a run's output stream tells the orchestrator, whichever harness produced it. */
export type AgentEvent =
  | { kind: "session"; sessionId: string; model: string | null }
  | { kind: "report"; report: Report; raw: unknown }
  | { kind: "bad-report"; error: string }
  | { kind: "agent"; id: string; parentId: string | null; label: string; model: string | null; state: "running" | "done" }
  | { kind: "usage"; inputTokens: number; outputTokens: number; cachedInputTokens: number; costUsd: number }
  | { kind: "result"; ok: boolean; sessionId: string | null; error: string | null };
