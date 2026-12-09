import type { Stage, Status } from "@factory/shared";
import { STAGE_META } from "../components/panel/stages";

export type OutcomeTone = "good" | "bad" | "warn" | "wait" | "info" | "neutral";

/** What happened in one timeline entry, in plain words, from the entry and the one after it. */
/** `detail`: what the stage did to pass, from the agent, when it recorded it. */
export type Outcome = { tone: OutcomeTone; text: string; detail?: string };

type Entry = Status["timeline"][number];

const WORKING: readonly Stage[] = ["triage", "investigating", "implementing", "verifying"];

const label = (stage: Stage) => STAGE_META[stage].label;
/** `text` followed by the entry's own note, without repeating a prefix the note already has ("Paused: ..."). */
const withDetail = (text: string, detail: string) => {
  const note = detail.replace(new RegExp(`^${text}:\\s*`, "i"), "").trim();
  return note ? `${text}: ${note}` : text;
};
/** A reset time as the factory writes it: UTC, to the minute. */
const utcTime = (iso: string) => `${new Date(iso).toISOString().slice(11, 16)} UTC`;

/**
 * The outcome of each timeline entry. An entry's outcome is decided by what the job did next: the
 * entry after it says whether the stage passed, was sent back, asked the owner, failed, and so on.
 * The last entry is the job's current state. `pausedUntil` is the usage-limit reset, if one holds.
 */
export function stageOutcomes(timeline: readonly Entry[], pausedUntil: string | null = null, now = Date.now()): Outcome[] {
  return timeline.map((entry, i) => {
    const next = timeline[i + 1];
    return next ? between(entry, next) : current(entry, pausedUntil, now);
  });
}

/** How a stage ended, given the entry that followed it. */
function between(entry: Entry, next: Entry): Outcome {
  if (entry.stage === "failed") return { tone: "bad", text: withDetail("Failed", entry.summary) };
  if (entry.stage === "stopped") return { tone: "neutral", text: withDetail("Stopped", entry.summary) };
  if (entry.stage === "done") return { tone: "good", text: entry.summary || "Merged" };
  if (next.stage === "implementing" && (entry.stage === "verifying" || entry.stage === "pr")) {
    return { tone: "warn", text: withDetail("Sent back to implementing", next.summary) };
  }
  switch (next.stage) {
    case "waiting":
      return { tone: "wait", text: withDetail("Asked you", next.summary) };
    case "paused":
      return { tone: "wait", text: withDetail("Paused", next.summary) };
    case "failed":
      return { tone: "bad", text: withDetail("Failed", next.summary) };
    case "stopped":
      return { tone: "neutral", text: withDetail("Stopped", next.summary) };
    case "done":
      return { tone: "good", text: next.summary || "Merged" };
  }
  if (entry.stage === "waiting") return { tone: "info", text: "Answered, resumed" };
  if (entry.stage === "paused") return { tone: "info", text: "Resumed" };
  if (entry.stage === "queued") return { tone: "info", text: `Started, moved to ${label(next.stage)}` };
  if (entry.stage === "pr") return { tone: "info", text: `PR closed or reopened, moved to ${label(next.stage)}` };
  if (WORKING.includes(entry.stage)) return { tone: "good", text: `Passed, moved to ${label(next.stage)}`, detail: next.result || undefined };
  return { tone: "info", text: `Moved to ${label(next.stage)}` };
}

/** The current state of the job, for its last entry. */
function current(entry: Entry, pausedUntil: string | null, now: number): Outcome {
  if (pausedUntil && Date.parse(pausedUntil) > now) {
    return { tone: "wait", text: `Paused: the Claude usage limit, resumes at ${utcTime(pausedUntil)}` };
  }
  switch (entry.stage) {
    case "queued":
      return { tone: "info", text: "Waiting for a free slot" };
    case "waiting":
      return { tone: "wait", text: withDetail("Waiting on you", entry.summary) };
    case "paused":
      return { tone: "wait", text: withDetail("Paused", entry.summary) };
    case "pr":
      return { tone: "info", text: withDetail("PR open, waiting on CI and the merge decision", entry.summary) };
    case "done":
      return { tone: "good", text: entry.summary || "Merged" };
    case "failed":
      return { tone: "bad", text: withDetail("Failed", entry.summary) };
    case "stopped":
      return { tone: "neutral", text: withDetail("Stopped", entry.summary) };
    default:
      return { tone: "info", text: "In progress" };
  }
}
