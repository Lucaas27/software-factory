import { launchEffort, modelFor } from "@factory/shared";
import { parseClaudeLine } from "../agents/claude";
import { parseCodexLine } from "../agents/codex";
import type { AgentEvent } from "../agents/events";
import type { Job } from "../source/issues";

/** What an executor remembers about an agent's output between polls; the executors' state files extend it. */
export type StreamState = {
  sessionId: string | null;
  /** The last cost Claude reported for each session, so a resumed run is charged only what it added. */
  sessionCosts: Record<string, number>;
  /** Codex reports a thread's token totals so far; what each thread had before its latest run. */
  sessionTotals: Record<string, { input: number; output: number; cached: number; cost: number }>;
};

/** Parses complete lines of a harness's output into events, updating the session and cost bookkeeping in `state`. */
export function parseLines(job: Job, state: StreamState, text: string): { events: AgentEvent[]; sawResult: boolean } {
  const events: AgentEvent[] = [];
  let sawResult = false;
  for (const line of text.split("\n")) {
    const stage = job.status.timeline.at(-1)?.stage;
    const effort = launchEffort(job.status, stage) ?? null;
    const parsed = job.status.harness === "codex" ? parseCodexLine(line, { sessionId: state.sessionId, model: modelFor(job.status, stage), effort }) : parseClaudeLine(line, { effort });
    for (const e of parsed) {
      if (e.kind === "session") state.sessionId = e.sessionId;
      if (e.kind === "result") sawResult = true;
      if (e.kind === "usage" && job.status.harness === "codex" && e.sessionId) {
        // Codex reports the thread's totals so far: what this run added is the difference.
        const before = state.sessionTotals[e.sessionId];
        const total = { input: e.inputTokens, output: e.outputTokens, cached: e.cachedInputTokens, cost: e.costUsd };
        if (before && total.input >= before.input && total.output >= before.output && total.cached >= before.cached) {
          e.inputTokens -= before.input;
          e.outputTokens -= before.output;
          e.cachedInputTokens -= before.cached;
          e.costUsd = Math.max(0, total.cost - before.cost);
        }
        state.sessionTotals[e.sessionId] = total;
      } else if (e.kind === "usage" && e.sessionId && e.sessionCostUsd !== undefined) {
        const before = state.sessionCosts[e.sessionId];
        // A resumed run reports the session's cost so far: what it added is the difference.
        if (before !== undefined && e.costUsd < e.sessionCostUsd && e.sessionCostUsd >= before) e.costUsd = e.sessionCostUsd - before;
        state.sessionCosts[e.sessionId] = e.sessionCostUsd;
      }
      events.push(e);
    }
  }
  return { events, sawResult };
}
