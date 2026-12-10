// Every label the factory reads or writes. GitHub labels are the source of truth for a job's
// stage: exactly one stage label is on a claimed issue at a time.

export const TRIGGER_LABEL = "factory";

export const STAGES = [
  "queued",
  "triage",
  "investigating",
  "implementing",
  "verifying",
  "paused",
  "waiting",
  "pr",
  "done",
  "failed",
  "stopped",
] as const;
export type Stage = (typeof STAGES)[number];

/** Stages in which an agent is (or should be) doing work. */
export const WORKING_STAGES: readonly Stage[] = ["triage", "investigating", "implementing", "verifying"];
/** Stages after which the job needs nothing more from the factory. */
export const FINAL_STAGES: readonly Stage[] = ["done", "failed", "stopped"];

const STAGE_PREFIX = "factory:";
export const stageLabel = (stage: Stage) => `${STAGE_PREFIX}${stage}`;

/** Panel actions: the panel only writes labels and comments, the orchestrator acts on them. */
export const ACTION_LABELS = {
  mergeApproved: "factory:merge-approved",
  changesRequested: "factory:changes-requested",
  retry: "factory:retry",
  /** Owner pressed "Retry anyway" on a failed job: the next attempt starts with a fresh send-back count. Cleared on claim. */
  retryAnyway: "factory:retry-anyway",
  dismissed: "factory:dismissed",
  /** Owner asked for a queued issue to be claimed before the rest of the queue. Cleared on claim. */
  prioritise: "factory:prioritise",
  /** Owner pressed Start on a queued issue: claimed even while the queue is paused. Cleared on claim. */
  start: "factory:start",
} as const;

/** Keeps an issue out of the factory when a repo queues every open issue. */
export const SKIP_LABEL = "factory:skip";

/** An idea to discuss with the product manager; its comments are the conversation. */
export const IDEA_LABEL = "factory:idea";
/** An issue the product manager planned; it builds once the owner adds `factory`. */
export const BACKLOG_LABEL = "factory:backlog";

export const HARNESSES = ["claude", "codex"] as const;

/** Claude models offered in the panel's dropdowns, newest family first. */
export const CLAUDE_MODELS = [
  { id: "claude-fable-5-2", label: "Fable 5.2" },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
] as const;
/**
 * Codex models offered with a ChatGPT sign-in, newest family first. Every model the Codex CLI's
 * bundled list (codex-rs/models-manager/models.json, rust-v0.174.0) shows in its picker, minus the
 * GPT-5.x ones it already asks users to upgrade from.
 */
export const CODEX_MODELS = [
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
  { id: "gpt-6-astra", label: "GPT-6 Astra" },
  { id: "gpt-6-sol", label: "GPT-6 Sol" },
  { id: "gpt-6-luna", label: "GPT-6 Luna" },
] as const;
/** Models a fresh install starts with; Settings always holds an explicit choice. */
export const DEFAULT_MODELS = { claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" } as const;
/** Reasoning effort levels each harness accepts: Claude Code's `--effort`, Codex's `model_reasoning_effort`. */
export const CLAUDE_EFFORTS = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
] as const;
export const CODEX_EFFORTS = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
] as const;
/** The stages whose effort is set in Settings: the working stages, and `pm` for the product manager's chat turns. */
export const EFFORT_STAGES = ["triage", "investigating", "implementing", "verifying", "pm"] as const;
export type EffortStage = (typeof EFFORT_STAGES)[number];
/**
 * What a fresh install starts with. Reading and checking need little thinking; the change itself
 * gets the most. (Settings always holds an explicit level for every stage.)
 */
export const DEFAULT_EFFORTS = {
  claude: { triage: "low", investigating: "medium", implementing: "high", verifying: "medium", pm: "low" },
  codex: { triage: "low", investigating: "medium", implementing: "high", verifying: "medium", pm: "low" },
} as const satisfies Record<"claude" | "codex", Record<EffortStage, string>>;
/** Effort levels a harness accepts. */
export const effortLevels = (harness: "claude" | "codex"): readonly string[] => (harness === "claude" ? CLAUDE_EFFORTS : CODEX_EFFORTS).map((e) => e.id);
/** The entries of `efforts` that are valid levels for the harness; anything else is dropped. */
export const validEfforts = (harness: "claude" | "codex", efforts: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(efforts ?? {}).filter(([, v]) => effortLevels(harness).includes(v)));
/** A job's spend limit in USD (API-equivalent) until Settings says otherwise. */
export const DEFAULT_JOB_BUDGET_USD = 20;
/** Times the factory sends a job back for the same kind of problem before handing it over. */
export const MAX_SEND_BACKS = 3;
export type Harness = (typeof HARNESSES)[number];
export const EXECUTORS = ["local", "box"] as const;
export type Executor = (typeof EXECUTORS)[number];

export type Overrides = { harness?: Harness; executor?: Executor; model?: string; effort?: string; handover: boolean };

/** The one stage label on an issue; null when there is none. Throws when there are several. */
export function stageOf(labels: readonly string[]): Stage | null {
  const found = STAGES.filter((stage) => labels.includes(stageLabel(stage)));
  if (found.length > 1) throw new Error(`issue carries several stage labels: ${found.join(", ")}`);
  return found[0] ?? null;
}

/**
 * An issue the factory has been asked to build (`factory`) that has no stage yet: it waits for a
 * free slot, and the panel shows it as queued. Claiming it gives it a stage label.
 */
export function waitingForClaim(labels: readonly string[]): boolean {
  return labels.includes(TRIGGER_LABEL) && !STAGES.some((s) => labels.includes(stageLabel(s)));
}

/** The label set after moving to `stage`: every other stage label goes, everything else stays. */
export function withStage(labels: readonly string[], stage: Stage): string[] {
  const others = labels.filter((label) => !label.startsWith(STAGE_PREFIX) || !STAGES.some((s) => label === stageLabel(s)));
  return [...others, stageLabel(stage)];
}

/**
 * The labels after the owner presses Retry. A failed or stopped job loses its stage and gets the
 * trigger back, so it reads as queued at once and the next claim starts a new attempt. The retry
 * label is kept so the claim can say it was a retry. Dismissal is cleared.
 */
export function retryLabels(labels: readonly string[]): string[] {
  const finished = [stageLabel("failed"), stageLabel("stopped")];
  const kept = labels.filter((l) => l !== ACTION_LABELS.dismissed && !finished.includes(l));
  return [...new Set([...kept, TRIGGER_LABEL, ACTION_LABELS.retry])];
}

/** Label prefix that pins an issue to one machine: only that machine claims it, and a job running elsewhere is sent back. */
export const MACHINE_PREFIX = "machine:";

/** The machine an issue is pinned to (sent back to), or null when any machine may claim it. */
export function pinnedMachine(labels: readonly string[]): string | null {
  const found = labels.find((l) => l.startsWith(MACHINE_PREFIX));
  return found ? found.slice(MACHINE_PREFIX.length) : null;
}

/** The labels with the machine pin set to `machine`, or cleared when null. One pin at most. */
export function withPin(labels: readonly string[], machine: string | null): string[] {
  return [...labels.filter((l) => !l.startsWith(MACHINE_PREFIX)), ...(machine ? [`${MACHINE_PREFIX}${machine}`] : [])];
}

/** The labels after the owner prioritises a queued issue. Only a queued issue is prioritised; the flag is cleared when it is claimed. */
export function prioritiseLabels(labels: readonly string[]): string[] {
  return [...new Set([...labels, ACTION_LABELS.prioritise])];
}

/** Whether a queued issue carries the priority flag. */
export const isPrioritised = (labels: readonly string[]): boolean => labels.includes(ACTION_LABELS.prioritise);

/** Model ids a harness accepts in a `model:` label: the panel's dropdown lists. */
export const modelIds = (harness: Harness): readonly string[] => (harness === "claude" ? CLAUDE_MODELS : CODEX_MODELS).map((m) => m.id);

/** Prefixes of the tag labels that steer a job: harness, where it runs, model and effort. */
export const TAG_PREFIXES = ["harness:", "runs-on:", "model:", "effort:"] as const;
/** The tag labels on an issue, in label order. */
export const tagLabelsOf = (labels: readonly string[]): string[] => labels.filter((l) => TAG_PREFIXES.some((p) => l.startsWith(p)));

/**
 * The tag labels the factory can't honour, as plain sentences for the job: unknown values, and
 * two labels of one kind. Empty when every tag is usable. `harness` is the harness the job runs on
 * when no `harness:` label picks one, so `model:` and `effort:` are checked against it.
 */
export function tagProblems(labels: readonly string[], harness: Harness): string[] {
  const problems: string[] = [];
  const check = (prefix: string, allowed: readonly string[], what: string) => {
    const found = labels.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
    for (const value of found) if (!allowed.includes(value)) problems.push(`${prefix}${value} is not ${what}, so it is ignored.`);
    if (found.length > 1) problems.push(`${found.length} ${prefix} labels disagree, so the default applies.`);
  };
  check("harness:", HARNESSES, "a harness (claude or codex)");
  check("runs-on:", EXECUTORS, "a place to run (local or box)");
  const chosen = overridesOf(labels).harness ?? harness;
  check("model:", modelIds(chosen), `a ${chosen} model (${modelIds(chosen).join(", ")})`);
  check("effort:", effortLevels(chosen), `an effort ${chosen} accepts (${effortLevels(chosen).join(", ")})`);
  return problems;
}

/**
 * The labels after the owner picks a job's tags. Each kind is replaced; a kind left empty is dropped
 * (Settings default). Labels are only changed while the job is queued or not yet claimed.
 */
export function withTags(labels: readonly string[], tags: { harness?: string; executor?: string; model?: string; effort?: string }): string[] {
  const stage = stageOf(labels);
  if (stage !== null && stage !== "queued") return [...labels];
  const kept = labels.filter((l) => !TAG_PREFIXES.some((p) => l.startsWith(p)));
  const chosen = [
    tags.harness && `harness:${tags.harness}`,
    tags.executor && `runs-on:${tags.executor}`,
    tags.model && `model:${tags.model}`,
    tags.effort && `effort:${tags.effort}`,
  ].filter((l): l is string => Boolean(l));
  return [...kept, ...chosen];
}

/** Per-issue overrides. Two labels of one kind cancel each other, so the default applies. */
export function overridesOf(labels: readonly string[]): Overrides {
  const pick = <T extends string>(prefix: string, allowed: readonly T[]) => {
    const values = labels.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
    return values.length === 1 && (allowed as readonly string[]).includes(values[0]!) ? (values[0] as T) : undefined;
  };
  const models = labels.filter((l) => l.startsWith("model:")).map((l) => l.slice("model:".length));
  return {
    harness: pick("harness:", HARNESSES),
    executor: pick("runs-on:", EXECUTORS),
    model: models.length === 1 ? models[0] : undefined,
    effort: pick("effort:", CLAUDE_EFFORTS.map((e) => e.id)),
    handover: labels.includes("merge:handover"),
  };
}

/** Labels the factory creates on a repo it works in, with colours and descriptions. */
export const LABEL_SPECS: { name: string; color: string; description: string }[] = [
  { name: TRIGGER_LABEL, color: "5319e7", description: "Ask the software factory to work this issue" },
  ...STAGES.map((stage) => ({
    name: stageLabel(stage),
    color: stage === "failed" ? "d73a4a" : stage === "waiting" ? "fbca04" : stage === "done" ? "0e8a16" : "c5def5",
    description: `Factory stage: ${stage}`,
  })),
  { name: ACTION_LABELS.mergeApproved, color: "0e8a16", description: "Owner approved the factory's PR for merge" },
  { name: ACTION_LABELS.changesRequested, color: "d93f0b", description: "Owner sent the factory's PR back" },
  { name: ACTION_LABELS.retry, color: "5319e7", description: "Retry a failed factory job" },
  { name: ACTION_LABELS.retryAnyway, color: "b60205", description: "Retry a failed factory job with a fresh send-back count" },
  { name: ACTION_LABELS.dismissed, color: "ededed", description: "Owner dismissed this failure from the inbox" },
  { name: ACTION_LABELS.prioritise, color: "b60205", description: "Claim this queued issue before the rest of the queue" },
  { name: ACTION_LABELS.start, color: "0e8a16", description: "Start this queued issue now, even while the queue is paused" },
  { name: SKIP_LABEL, color: "ededed", description: "Never queue this issue, even when the repo queues every open issue" },
  { name: IDEA_LABEL, color: "fef2c0", description: "An idea to plan with the factory's product manager" },
  { name: BACKLOG_LABEL, color: "fef2c0", description: "Planned by the product manager; add factory to build it" },
  { name: "runs-on:local", color: "bfdadc", description: "Run this job on the orchestrator's machine" },
  { name: "runs-on:box", color: "bfdadc", description: "Run this job in an Upstash Box" },
  { name: "harness:claude", color: "d4c5f9", description: "Work this job with Claude Code" },
  { name: "harness:codex", color: "d4c5f9", description: "Work this job with Codex" },
  { name: "effort:low", color: "d4c5f9", description: "Use low reasoning effort for every stage of this job" },
  { name: "effort:high", color: "d4c5f9", description: "Use high reasoning effort for every stage of this job" },
  { name: "merge:handover", color: "f9d0c4", description: "Never auto-merge; hand the PR to the owner" },
];
