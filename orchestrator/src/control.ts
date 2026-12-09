import { z } from "zod";
import { DEFAULT_EFFORTS, DEFAULT_MODELS, EXECUTORS, HARNESSES, validEfforts } from "@factory/shared";
import type { GitHubPort, RepoRef } from "./github/port";

// Settings the panel edits, per-repo modes, heartbeats and the claim lease. Joined orchestrators
// keep these in the panel (PanelControl). The pinned "Factory control" issue below is the older
// home, still used by an orchestrator run without a panel; the panel copies its settings once and
// closes it. One comment per kind of record, each a hidden JSON block, so writers rarely collide.

export const CONTROL_TITLE = "Factory control";
const MARK = (kind: string) => `<!-- software-factory:${kind}`;
const block = (kind: string) => new RegExp(`<!-- software-factory:${kind}\\n([\\s\\S]*?)\\n-->`);

/** One level per stage; a stage left out (an older setting) starts at the factory's choice for it, so every stage is always explicit. */
const stageEfforts = (harness: "claude" | "codex") =>
  z
    .record(z.string(), z.string())
    .catch({})
    .default({})
    .transform((picked) => ({ ...DEFAULT_EFFORTS[harness], ...validEfforts(harness, picked) }) as Record<string, string>);

export const settingsSchema = z.object({
  // Every choice is explicit: an unset (older) value reads as the factory's starting choice, so no
  // orchestrator ever falls back to a default of its own.
  harness: z.enum(HARNESSES).default("claude"),
  executor: z.enum(EXECUTORS).default("local"),
  /** Jobs run at once by each orchestrator. */
  maxInFlight: z.number().int().min(1).max(32).default(4),
  /** Set from the panel's Queue bar: no machine claims queued jobs or resumes slot-paused ones. Running jobs carry on. */
  queuePaused: z.boolean().default(false),
  models: z
    .object({ claude: z.string().min(1).catch(DEFAULT_MODELS.claude).default(DEFAULT_MODELS.claude), codex: z.string().min(1).catch(DEFAULT_MODELS.codex).default(DEFAULT_MODELS.codex) })
    .default(DEFAULT_MODELS),
  /** Claude models per working stage (triage, investigating, implementing, verifying); unset stages use models.claude. */
  stageModels: z.record(z.string(), z.string()).default({}),
  /** The same for jobs on the Codex harness; unset stages use models.codex. */
  codexStageModels: z.record(z.string(), z.string()).default({}),
  /** Reasoning effort per stage (triage, investigating, implementing, verifying, and pm for product manager turns), for each harness. */
  efforts: z.object({ claude: stageEfforts("claude"), codex: stageEfforts("codex") }).catch({ claude: { ...DEFAULT_EFFORTS.claude }, codex: { ...DEFAULT_EFFORTS.codex } }).default({ claude: { ...DEFAULT_EFFORTS.claude }, codex: { ...DEFAULT_EFFORTS.codex } }),
  /** Spend limit per job attempt in USD; 0 turns it off. Unset means DEFAULT_JOB_BUDGET_USD. */
  jobBudgetUsd: z.number().min(0).max(10_000).optional(),
  /** What a month of the factory should cost at most (API-equivalent USD), shown on the Spend page. */
  monthlySpendUsd: z.number().positive().max(1_000_000).optional(),
  repos: z
    .record(
      z.string(),
      z.object({
        enabled: z.boolean().default(true),
        executor: z.enum(EXECUTORS).optional(),
        merge: z.enum(["off", "trial", "confident"]).default("off"),
        requireBugbot: z.boolean().default(false),
        /** "all" queues every open issue (oldest first); "labelled" waits for the `factory` label. */
        intake: z.enum(["labelled", "all"]).default("labelled"),
        /** Set from the board's lane header or Repositories: no machine starts or resumes this repo's queued jobs. Running jobs carry on. */
        paused: z.boolean().optional(),
      }),
    )
    .default({}),
});
export type Settings = z.infer<typeof settingsSchema>;

export const limitWindowSchema = z.object({ usedPct: z.number(), resetsAt: z.string().nullable() });
export type LimitWindow = z.infer<typeof limitWindowSchema>;
/** One plan's usage windows as a machine last saw them, and where it read them. */
export const harnessLimitsSchema = z.object({
  at: z.string(),
  source: z.string(),
  fiveHour: limitWindowSchema.nullable(),
  weekly: limitWindowSchema.nullable(),
});
export type HarnessLimits = z.infer<typeof harnessLimitsSchema>;
export const usageLimitsSchema = z.object({ claude: harnessLimitsSchema.nullable(), codex: harnessLimitsSchema.nullable(), claudeNote: z.string().optional() });
export type UsageLimits = z.infer<typeof usageLimitsSchema>;

export const heartbeatSchema = z.object({
  name: z.string(),
  placement: z.enum(["machine", "host"]),
  at: z.string(),
  inFlight: z.number(),
  maxInFlight: z.number(),
  load: z.number().nullable(),
  version: z.string(),
  /** The Claude and Codex plans' 5-hour and weekly usage; absent from machines that predate it. */
  limits: usageLimitsSchema.nullable().optional(),
  /** Set while the owner has paused this machine in the panel: it claims no new jobs but finishes what it runs. */
  paused: z.boolean().optional(),
  /** When the fields in `nullFields` first went missing and have stayed missing since; null while all are there. */
  nullSince: z.string().nullable().optional(),
  /** Readings this machine can't report right now (see missingHealthFields). */
  nullFields: z.array(z.string()).optional(),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

/** The readings a machine should always report. A missing one is a sign it needs a look. */
export function missingHealthFields(v: { load: number | null; limits?: UsageLimits | null }): string[] {
  // A missing Claude reading with a note saying why (the endpoint refused or limited us) is known, not a fault to look at.
  return [...(v.load === null ? ["load average"] : []), ...(v.limits?.claude || v.limits?.claudeNote ? [] : ["Claude plan reading"])];
}

/** What the panel says about this machine right now; see ControlPort.presence. */
export type Presence = { paused: boolean; claims: boolean; busy: number };

export const leaseSchema = z.object({ holder: z.string(), until: z.string() });
export type Lease = z.infer<typeof leaseSchema>;

export const LEASE_MS = 3 * 60_000;

/** Where an orchestrator reads its settings and reports its heartbeat and claim lease. */
export interface ControlPort {
  settings(): Promise<Settings>;
  beat(hb: Heartbeat): Promise<void>;
  acquireLease(holder: string, now?: number): Promise<boolean>;
  /** True while the owner has paused this machine in the panel. A paused machine claims no new jobs. */
  paused?(): Promise<boolean>;
  /**
   * Read fresh once per tick: this machine's pause and claim switch, and the jobs the other joined
   * machines are running (they share one plan, so they count against the one cap).
   */
  presence?(): Promise<Presence>;
  /** True while the queue is paused in the panel, read fresh rather than from the settings snapshot a tick began with. */
  queuePaused?(): Promise<boolean>;
  /** True while the owner has paused this repo's queue in the panel, read fresh like queuePaused. */
  repoPaused?(repo: string): Promise<boolean>;
  /** Names of the machines joined in the panel, or null when there is no panel to ask. */
  machines?(): Promise<string[] | null>;
  /** Appends lines to a job attempt's live view in the panel. */
  activity?(job: string, attempt: number, lines: ActivityLine[]): Promise<void>;
}

export const activityLineSchema = z.object({ at: z.string(), text: z.string().max(400), tool: z.string().max(80).nullable(), nested: z.boolean() });
export type ActivityLine = z.infer<typeof activityLineSchema>;

/** The lease to write when `holder` asks for it, or null while someone else holds it. */
export function leaseFor(current: Lease | null, holder: string, now: number): Lease | null {
  if (current && current.holder !== holder && Date.parse(current.until) > now) return null;
  return { holder, until: new Date(now + LEASE_MS).toISOString() };
}

function readBlock<T>(body: string, kind: string, schema: z.ZodType<T>): T | null {
  const m = block(kind).exec(body);
  if (!m) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(m[1]!));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const writeBlock = (kind: string, title: string, value: unknown) =>
  `**${title}**\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n\n${MARK(kind)}\n${JSON.stringify(value)}\n-->`;

const creating = new Map<string, Promise<number>>();

export class Control implements ControlPort {
  private issueNumber: number | null = null;
  private held: { holder: string; until: number } | null = null;

  constructor(
    private readonly gh: GitHubPort,
    private readonly repo: RepoRef,
  ) {}

  /** The control issue's number, creating and pinning it the first time. */
  async ensure(): Promise<number> {
    if (this.issueNumber) return this.issueNumber;
    // Calls made at the same moment share one lookup, so they can't each create an issue.
    const key = `${this.repo.owner}/${this.repo.repo}`;
    let pending = creating.get(key);
    if (!pending) {
      pending = this.findOrCreate().finally(() => creating.delete(key));
      creating.set(key, pending);
    }
    return (this.issueNumber = await pending);
  }

  private async findOrCreate(): Promise<number> {
    const found = await this.gh.findIssueByTitle(this.repo, CONTROL_TITLE);
    if (found) return found.number;
    const created = await this.gh.createIssue(this.repo, {
      title: CONTROL_TITLE,
      body: "The software factory keeps its settings, heartbeats and claim lease in this issue's comments. Change settings from the panel. Please don't close it.",
    });
    await this.gh.pinIssue(this.repo, created.number);
    return created.number;
  }

  private async record<T>(kind: string, schema: z.ZodType<T>): Promise<{ id: number | null; value: T | null }> {
    const n = await this.ensure();
    const c = (await this.gh.comments(this.repo, n)).find((x) => x.body.includes(MARK(kind) + "\n"));
    return c ? { id: c.id, value: readBlock(c.body, kind, schema) } : { id: null, value: null };
  }
  private async save(kind: string, title: string, id: number | null, value: unknown) {
    const body = writeBlock(kind, title, value);
    if (id) await this.gh.updateComment(this.repo, id, body);
    else await this.gh.createComment(this.repo, await this.ensure(), body);
  }

  async settings(): Promise<Settings> {
    return (await this.record("settings", settingsSchema)).value ?? settingsSchema.parse({});
  }
  async saveSettings(settings: z.input<typeof settingsSchema>) {
    const { id } = await this.record("settings", settingsSchema);
    await this.save("settings", "Settings", id, settingsSchema.parse(settings));
  }

  /**
   * The settings kept in an existing control issue, after which the issue is closed with a note.
   * Null when there is no open control issue. Never creates one.
   */
  async retire(note: string): Promise<Settings | null> {
    const found = await this.gh.findIssueByTitle(this.repo, CONTROL_TITLE);
    if (!found || found.state !== "open") return null;
    this.issueNumber = found.number;
    const settings = (await this.record("settings", settingsSchema)).value ?? settingsSchema.parse({});
    await this.gh.createComment(this.repo, found.number, note);
    await this.gh.setIssueState(this.repo, found.number, "closed");
    return settings;
  }

  async beat(hb: Heartbeat) {
    const kind = `heartbeat:${hb.name}`;
    const { id } = await this.record(kind, heartbeatSchema);
    await this.save(kind, `Heartbeat · ${hb.name}`, id, hb);
  }

  /** Every orchestrator's last heartbeat, newest first. */
  async heartbeats(): Promise<Heartbeat[]> {
    const n = await this.ensure();
    return (await this.gh.comments(this.repo, n))
      .map((c) => {
        const m = /<!-- software-factory:heartbeat:[^\n]*\n([\s\S]*?)\n-->/.exec(c.body);
        if (!m) return null;
        try {
          const parsed = heartbeatSchema.safeParse(JSON.parse(m[1]!));
          return parsed.success ? parsed.data : null;
        } catch {
          return null;
        }
      })
      .filter((h): h is Heartbeat => h !== null)
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  async lease(): Promise<Lease | null> {
    return (await this.record("lease", leaseSchema)).value;
  }

  /**
   * Takes or renews the claim lease. Only the holder claims new jobs. Comment edits are
   * last-write-wins, so after writing we read back and hold the lease only if our write stuck.
   */
  async acquireLease(holder: string, now = Date.now()): Promise<boolean> {
    // While we hold it with more than half left, nobody else can take it: skip the round trips.
    if (this.held?.holder === holder && this.held.until - now > LEASE_MS / 2) return true;
    const { id, value } = await this.record("lease", leaseSchema);
    const next = leaseFor(value, holder, now);
    if (!next) return false;
    await this.save("lease", "Claim lease", id, next);
    const after = await this.record("lease", leaseSchema);
    const won = after.value?.holder === holder;
    this.held = won ? { holder, until: Date.parse(after.value!.until) } : null;
    return won;
  }
}
