import { z } from "zod";
import { askSchema } from "./ask";
import { browserCheckSchema, decisionSchema } from "./decision";
import { EXECUTORS, HARNESSES, STAGES } from "./labels";

// The one factory-owned comment on each claimed issue. People read the visible part; the hidden
// JSON block holds what labels can't. GitHub caps a comment at 65,536 characters.

export const STATUS_MARKER = "<!-- software-factory:status";
const BLOCK_RE = /<!-- software-factory:status\n([\s\S]*?)\n-->/;
export const MAX_COMMENT_CHARS = 65_536;
const MAX_TIMELINE = 200;

const usage = z.object({
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  cachedInputTokens: z.number().default(0),
  costUsd: z.number().default(0),
});

const agent = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  label: z.string(),
  model: z.string().nullable(),
  state: z.enum(["running", "done"]),
  usage: usage.default({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 }),
});

export const statusSchema = z.object({
  version: z.literal(1),
  attempt: z.number().int().positive(),
  branch: z.string().nullable(),
  harness: z.enum(HARNESSES),
  model: z.string(),
  /** Per working stage, a model that replaces `model` while the job is in that stage (Claude only). */
  stageModels: z.record(z.string(), z.string()).default({}),
  /** Reasoning effort per working stage, copied from Settings at claim; empty on jobs from before efforts existed (then the CLI's own default applies). */
  efforts: z.record(z.string(), z.string()).default({}),
  /** The effort the agent's current session was started with. */
  runEffort: z.string().nullable().default(null),
  /** The model the agent's current session started with, from its init line. */
  runModel: z.string().nullable().default(null),
  /** The stage the factory last restarted the session for, on that stage's model; only once per stage. */
  handedOver: z.string().nullable().default(null),
  executor: z.enum(EXECUTORS),
  /** Tag labels the factory ignored at claim (unknown values, or two of one kind), shown on the job. */
  tagNotes: z.array(z.string()).default([]),
  orchestrator: z.string(),
  boxId: z.string().nullable().default(null),
  snapshotId: z.string().nullable().default(null),
  sessionId: z.string().nullable().default(null),
  pr: z.number().int().nullable().default(null),
  question: z.string().nullable().default(null),
  /** The waiting question as structured options, when the agent gave them; the panel shows buttons. */
  ask: askSchema.nullable().default(null),
  lastReplyId: z.number().int().nullable().default(null),
  /** Secrets (environment variable names) the waiting question asks the owner to add in the panel. */
  needsSecrets: z.array(z.string()).default([]),
  /** Set while the job waits for the Claude plan's usage limit to reset; the factory then continues the same session. */
  pausedUntil: z.string().nullable().default(null),
  /** Times the factory asked a run that ended without a final report to continue. */
  nudges: z.number().int().nonnegative().default(0),
  /** Spend limit for this attempt in USD, copied from Settings at claim; null means none. */
  budgetUsd: z.number().positive().nullable().default(null),
  /** Times the factory sent this attempt back, by reason: PR rules, merge conflicts, failing CI. */
  sendBacks: z.object({ rules: z.number().default(0), conflict: z.number().default(0), ci: z.number().default(0) }).default({ rules: 0, conflict: 0, ci: 0 }),
  /** The head commit the factory last asked the agent to fix CI on, so one red run is sent once. */
  ciSentFor: z.string().nullable().default(null),
  /** `result`: what the stage before this one did to get here, as the agent reported it on entering this stage. */
  timeline: z.array(z.object({ stage: z.enum(STAGES), at: z.string(), summary: z.string().default(""), result: z.string().optional() })).default([]),
  agents: z.array(agent).default([]),
  /** What earlier attempts did and how they ended, newest last (at most three), so a retry builds on them. */
  history: z
    .array(
      z.object({
        attempt: z.number().int().positive(),
        ended: z.string(),
        reason: z.string().default(""),
        branch: z.string().nullable().default(null),
        pr: z.number().int().nullable().default(null),
        steps: z.array(z.string()).default([]),
        unmet: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  /** Spend per attempt, keyed by attempt number. */
  spend: z.record(z.string(), usage).default({}),
  /** Spend in USD by UTC day (YYYY-MM-DD), across attempts, for the Spend page. */
  spendDays: z.record(z.string(), z.number()).default({}),
  /** What the factory's `verify` tool ran at a commit; only its own results count. */
  evidence: z
    .object({ sha: z.string(), passed: z.boolean(), checks: z.array(z.object({ name: z.string(), command: z.string().optional(), exitCode: z.number() })) })
    .nullable()
    .default(null),
  /** Tool-use ids of the agent's `verify` calls whose results haven't arrived yet. */
  verifyCalls: z.array(z.string()).default([]),
  /** Set when the factory merged the PR; it watches the base branch for an hour afterwards. */
  merged: z
    .object({ sha: z.string(), base: z.string(), at: z.string(), reverted: z.boolean().default(false), watchEnded: z.boolean().default(false) })
    .nullable()
    .default(null),
  assessment: z
    .object({
      recommendation: z.enum(["merge", "handover"]),
      confident: z.boolean(),
      reason: z.string().nullable().default(null),
      interpretation: z.string(),
      assumptions: z.array(z.string()).default([]),
      screenshots: z.array(z.object({ url: z.string(), caption: z.string() })).default([]),
      acceptance: z.array(z.object({ criterion: z.string(), met: z.boolean(), evidence: z.string().default("") })).default([]),
      /** Whether the changed UI was checked in a browser; absent on assessments stored before it existed. */
      browser: browserCheckSchema.nullable().default(null),
      /** The structured merge decision; absent on assessments stored before it existed. */
      decision: decisionSchema.nullable().default(null),
    })
    .nullable()
    .default(null),
  updatedAt: z.string(),
});
export type Status = z.infer<typeof statusSchema>;

/** The hidden status in a comment body; null when the body has none or it is unreadable. */
export function parseStatus(body: string): Status | null {
  const m = BLOCK_RE.exec(body);
  if (!m) return null;
  try {
    const parsed = statusSchema.safeParse(JSON.parse(m[1]!));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type AttemptSummary = Status["history"][number];

const MAX_HISTORY = 3;
const MAX_STEPS = 12;

/** What an attempt did, from its timeline since it was queued, for the next attempt to read. */
export function summarizeAttempt(status: Status): AttemptSummary {
  const start = status.timeline.findLastIndex((t) => t.stage === "queued");
  const own = status.timeline.slice(Math.max(0, start + 1));
  const last = own.at(-1);
  return {
    attempt: status.attempt,
    ended: last?.stage ?? "queued",
    reason: last && (last.stage === "failed" || last.stage === "stopped") ? last.summary.slice(0, 1000) : "",
    branch: status.branch,
    pr: status.pr,
    steps: own.filter((t) => t.summary).slice(-MAX_STEPS).map((t) => `${t.stage}: ${t.summary.slice(0, 300)}`),
    unmet: (status.assessment?.acceptance ?? []).filter((a) => !a.met).map((a) => a.criterion.slice(0, 300)),
  };
}

/** The history a new attempt carries: the old one's, plus the attempt that just ended. */
export const nextHistory = (previous: Status): AttemptSummary[] => [...previous.history, summarizeAttempt(previous)].slice(-MAX_HISTORY);

export const isStatusComment = (body: string) => body.includes(STATUS_MARKER);

const money = (usd: number) => `$${usd.toFixed(2)}`;

/**
 * The job's screenshots as the issue shows them. A repo copy (the screenshot branch) is an image;
 * a copy in the panel's storage (`sb:`) can't render on GitHub, so only its caption is listed.
 */
export function screenshotLines(shots: readonly { url: string; caption: string }[]): string[] {
  if (!shots.length) return [];
  const lines = ["**Screenshots**", ""];
  for (const shot of shots) {
    const caption = shot.caption.replace(/[\r\n]+/g, " ").trim() || "Screenshot";
    if (shot.url.startsWith("sb:")) lines.push(`- ${caption} (kept in the panel for 30 days)`);
    else lines.push(`${caption}`, "", `![${caption.replace(/[[\]]/g, "")}](${shot.url})`, "");
  }
  if (lines.at(-1) !== "") lines.push("");
  return lines;
}

/** The full comment body: a short human summary, the screenshots, plus the hidden JSON. */
export function renderStatus(status: Status): string {
  const trimmed: Status = { ...status, timeline: status.timeline.slice(-MAX_TIMELINE) };
  const last = trimmed.timeline.at(-1);
  const total = Object.values(trimmed.spend).reduce((sum, u) => sum + u.costUsd, 0);
  const shots = screenshotLines(trimmed.assessment?.screenshots ?? []);
  const lines = [
    `**Software factory** · attempt ${trimmed.attempt} · ${trimmed.harness} (${trimmed.model}) on ${trimmed.executor}`,
    "",
    last ? `Stage: **${last.stage}**${last.summary ? `: ${last.summary}` : ""}` : "Stage: **queued**",
    trimmed.branch ? `Branch: \`${trimmed.branch}\`` : null,
    trimmed.pr ? `Pull request: #${trimmed.pr}` : null,
    `Spend: ${money(total)} (API-equivalent)`,
    "",
    ...shots,
    "_This comment is updated by the factory. Please don't edit it._",
    "",
    `${STATUS_MARKER}\n${JSON.stringify(trimmed)}\n-->`,
  ].filter((line) => line !== null);
  const body = lines.join("\n");
  if (body.length > MAX_COMMENT_CHARS) {
    if (trimmed.timeline.length > 10) return renderStatus({ ...trimmed, timeline: trimmed.timeline.slice(-Math.floor(trimmed.timeline.length / 2)) });
    throw new Error(`status comment is ${body.length} characters, over GitHub's ${MAX_COMMENT_CHARS}`);
  }
  return body;
}

/**
 * What a verifying stage checked, in plain words, from the verify tool's evidence: the checks it
 * ran and whether each passed. Empty when verify hasn't run.
 */
export function checksResult(evidence: Status["evidence"]): string {
  if (!evidence || evidence.checks.length === 0) return "";
  // The command says what ran ("test (bun test)"), so a generic name like "test" stays specific.
  const names = (ok: boolean) => evidence.checks.filter((c) => (c.exitCode === 0) === ok).map((c) => (c.command ? `${c.name} (${c.command})` : c.name));
  const failed = names(false);
  if (failed.length) return `Checks failed: ${failed.join(", ")}`;
  return `Checks passed: ${names(true).join(", ")}`;
}

/** The model a job runs with in a stage: the stage's own model if one is set, else the job's. */
export const modelFor = (status: Pick<Status, "model" | "stageModels">, stage: string | undefined) => (stage && status.stageModels[stage]) || status.model;

/** The effort a job runs with in a stage; undefined when the job has none set. */
export const effortFor = (status: Pick<Status, "efforts">, stage: string | undefined): string | undefined => (stage ? status.efforts[stage] : undefined) || undefined;

/**
 * The effort a run is started with, given the stage the job is in when it starts or resumes. A run
 * that starts or resumes outside a working stage (queued, waiting, in a PR) is about to enter one:
 * triage after a start or an answer, implementing after a send-back.
 */
export const launchEffort = (status: Pick<Status, "efforts">, stage: string | undefined): string | undefined =>
  effortFor(status, stage) ?? effortFor(status, stage === "pr" ? "implementing" : stage === "queued" || stage === "waiting" ? "triage" : undefined);

/** Model ids as the CLI reports them can carry suffixes, such as a context size. */
export const sameModel = (a: string, b: string) => a === b || a.startsWith(b) || b.startsWith(a);

/** How many times verifying sent the job back to implementing. */
/** Timeline summary of the queued entry that starts an attempt after "Retry anyway". */
export const CAP_RESET_SUMMARY = "Send-back count reset by the owner (Retry anyway)";

/**
 * Send-backs from verifying to implementing within the current attempt. Each attempt opens with a queued
 * entry, so its count starts at zero; "Retry anyway" also opens one, and is logged on it.
 */
export function reworks(status: Pick<Status, "timeline">): number {
  let start = -1;
  status.timeline.forEach((t, i) => {
    if (t.stage === "queued" || t.summary.startsWith(CAP_RESET_SUMMARY)) start = i;
  });
  let n = 0;
  status.timeline.forEach((t, i) => {
    if (i > start && t.stage === "implementing" && status.timeline[i - 1]?.stage === "verifying") n++;
  });
  return n;
}
