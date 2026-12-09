import { loadavg } from "node:os";
import { ACTION_LABELS, DEFAULT_JOB_BUDGET_USD, FINAL_STAGES, STAGES, pinnedMachine, stageLabel, type Stage } from "@factory/shared";
import type { Config } from "./config";
import { Control, missingHealthFields, type ControlPort, type Presence } from "./control";
import { applyEvents, LIMIT_WAIT_MS } from "./apply";
import { jobKey, type JobExecutor } from "./executor";
import { NO_BOX_KEY } from "./executors/box";
import { handlePr } from "./merge";
import { releaseBox, sweepBoxes, type BoxSweeper } from "./box-sweep";
import { sweepBranches } from "./branch-sweep";
import { watchMerges } from "./watch";
import { firstPrompt } from "./prompt";
import { answerPrompt } from "./questions";
import type { Executor } from "@factory/shared";
import { parseRepo, repoKey, type GitHubPort, type Issue, type RepoRef } from "./github/port";
import { ClaimLost, IssueSource, type Blocked, type Job } from "./source/issues";
import type { AgentEvent } from "./agents/events";
import type { UsageTracker } from "./limits";
import { ideasNeedingReply, replyToIdea, UsageLimitError, type PmRunner } from "./ideas";

// One pass of the orchestrator: renew the lease and heartbeat, act on jobs in flight (stops,
// answers), then claim new work into free slots. A pass is safe to repeat at any point.

const LIVE_STAGES = STAGES.filter((s) => !FINAL_STAGES.includes(s));
const RECENT_MS = 7 * 24 * 60 * 60_000;
/** Heartbeats are rewritten at least this often; the panel calls a machine offline after 3 minutes. */
const BEAT_EVERY_MS = 60_000;
const SWEEP_EVERY_MS = 2 * 60_000;
const BRANCH_SWEEP_EVERY_MS = 10 * 60_000;

/** Most open issues labelled into the factory per repo per tick; the rest follow on later ticks. */
const INTAKE_PER_TICK = 25;

export type TickReport = { leader: boolean; claimed: string[]; blocked?: string[]; queuedDependencies?: string[]; intake?: string[]; stopped: string[]; paused?: string[]; resumed: string[]; moved: string[]; merged: string[]; reverted: string[]; errors: string[] };
export type Executors = Record<Executor, JobExecutor>;

export class Orchestrator {
  private readonly control: ControlPort;
  private readonly source: IssueSource;
  private readonly labelled = new Set<string>();
  private lastBeat: { at: number; inFlight: number; maxInFlight: number; limits: string; paused: boolean } | null = null;
  /** Plan usage this machine sees; reported with the heartbeat. */
  usage: UsageTracker | null = null;
  /** Live jobs with an agent that may be working: not waiting for the owner, at a PR, or paused for the usage limit. */
  private working = 0;

  constructor(
    private readonly gh: GitHubPort,
    private readonly config: Config,
    private readonly executors: Executors,
    private readonly name: string,
    private readonly version = "0.0.0",
    private readonly now: () => Date = () => new Date(),
    control?: ControlPort,
    private readonly pm?: PmRunner,
  ) {
    if (!control && !config.controlRepo) throw new Error("no panel to report to: join this orchestrator from the panel, or set controlRepo in its config");
    this.control = control ?? new Control(gh, parseRepo(config.controlRepo!));
    this.source = new IssueSource(gh, config.owners, name, now);
  }

  async tick(): Promise<TickReport> {
    const report: TickReport = { leader: false, claimed: [], stopped: [], resumed: [], moved: [], merged: [], reverted: [], errors: [] };
    // A paused machine neither takes nor renews the lease, so another machine leads and claims.
    // It still runs, answers and merges its own jobs, and keeps reporting in.
    // One read of the panel per tick: this machine's pause and claim switch, and what the other machines run.
    const presence: Presence = (await this.control.presence?.()) ?? { paused: (await this.control.paused?.()) ?? false, claims: true, busy: 0 };
    const paused = presence.paused;
    // The lease now only picks the machine that runs housekeeping (intake, sweeps, the PM). Claiming
    // doesn't depend on it: every machine that isn't paused and has claims on claims its own jobs.
    report.leader = this.leader = !paused && (await this.control.acquireLease(this.name, this.now().getTime()));
    const settings = await this.control.settings();
    const maxInFlight = settings.maxInFlight;
    const repos = (await this.gh.repos()).filter((r) => settings.repos[repoKey(r)]?.enabled === true);
    const beat = async (inFlight: number) => {
      // Write a heartbeat only when something changed or it is getting old.
      const at = this.now().getTime();
      await this.usage?.refresh().catch(() => {});
      const limits = this.usage?.snapshot() ?? null;
      const limitsKey = JSON.stringify(limits);
      const same = this.lastBeat && this.lastBeat.inFlight === inFlight && this.lastBeat.maxInFlight === maxInFlight && this.lastBeat.limits === limitsKey && this.lastBeat.paused === paused;
      if (same && at - this.lastBeat!.at < BEAT_EVERY_MS) return;
      this.lastBeat = { at, inFlight, maxInFlight, limits: limitsKey, paused };
      const load = loadavg()[0] ?? null;
      const nullFields = missingHealthFields({ load, limits });
      // How long the missing readings have been missing: the panel flags a machine that stays this way.
      this.nullSince = nullFields.length ? (this.nullSince ?? this.now().toISOString()) : null;
      await this.control.beat({
        name: this.name,
        placement: this.config.placement,
        at: this.now().toISOString(),
        inFlight,
        maxInFlight,
        load,
        version: this.version,
        limits,
        nullSince: this.nullSince,
        nullFields,
        ...(paused ? { paused: true } : {}),
      });
    };
    // Report in before the slow part, so a new machine shows up in the panel at once.
    if (!this.beaten) await beat(0);
    this.beaten = true;
    // Each machine runs its own jobs, whether or not it leads: their agents and output are local.
    // Jobs of a joined machine that's offline wait for it. Jobs of a removed machine wait too, in
    // case it joins again, until the owner retries or stops them; then the leader lets them go.
    const all = await this.liveJobs(repos, report);
    const joined = (await this.control.machines?.()) ?? null;
    const mine = (j: Job) => j.status.orchestrator === this.name;
    // Without a panel there is one machine, so the leader takes every job, as before.
    const live = all.filter((j) => mine(j) || (joined === null && report.leader));
    if (report.leader && joined) {
      for (const job of all.filter((j) => !mine(j) && !joined.includes(j.status.orchestrator))) {
        const key = `${repoKey(job.issue.repo)}#${job.issue.number}`;
        const want = IssueSource.stopWanted(job);
        if (!want.stop && !job.issue.labels.includes(ACTION_LABELS.retry)) continue;
        try {
          const why = want.stop ? `the issue was ${want.why === "closed" ? "closed" : "unlabelled"}` : "a retry was asked for";
          await this.source.note(job, `orphaned:${job.status.attempt}`, `Stopped because ${why} while ${job.status.orchestrator}, the machine running it, is no longer joined. If that machine joins again, it stops its agent for this attempt.`);
          await this.source.moveStage(job, "stopped", `Stopped: ${job.status.orchestrator} was removed`);
          report.stopped.push(key);
        } catch (error) {
          report.errors.push(`${key}: ${(error as Error).message}`);
        }
      }
    }
    const at = this.now().getTime();
    this.working = live.filter((j) => takesSlot(j, at)).length;
    await beat(this.working);
    this.running = new Map(live.filter((j) => !IssueSource.stopWanted(j).stop).map((j) => [jobKey(j), j]));
    await this.stopStrays(live, report);

    let inFlight = 0;
    // Jobs sent back from a PR or answered by the owner take the next free slot, ahead of queued
    // work. A running job is never paused to make room for them. `busy` starts from every job
    // holding a slot this tick (complete before the loop, so job order doesn't matter) and counts
    // each sent-back job that resumes.
    let busy = this.working;
    // Codex jobs with an agent running count against the machine's Codex slots.
    let codexBusy = live.filter((j) => j.status.harness === "codex" && !["waiting", "pr"].includes(stageOfJob(j) ?? "") && !(j.status.pausedUntil && Date.parse(j.status.pausedUntil) > at)).length;
    for (let job of live) {
      const key = `${repoKey(job.issue.repo)}#${job.issue.number}`;
      try {
        // A handed-over PR first: its merge closes the issue, which must not read as a stop.
        if (stageOfJob(job) === "pr") {
          const repoSettings = settings.repos[repoKey(job.issue.repo)];
          const wasStage = stageOfJob(job);
          const handled = await handlePr(this.gh, this.source, this.executorFor(job), this.config.owners, job, {
            mode: repoSettings?.merge ?? "off",
            requireBugbot: repoSettings?.requireBugbot ?? false,
          }, this.now(), busy < maxInFlight);
          job = handled.job;
          if (stageOfJob(job) !== wasStage && takesSlot(job, this.now().getTime())) {
            busy++;
            inFlight++;
          }
          const kind = handled.decision?.kind;
          if (kind === "merge" || kind === "merged") report.merged.push(key);
          if (kind && kind !== "wait" && kind !== "handover") report.moved.push(`${key}:${stageOfJob(job)}`);
          if (kind === "merged" || kind === "closed" || (kind === "merge" && stageOfJob(job) === "done")) continue;
        }
        // Sent back from the panel to another machine: stop the run here; the pinned machine claims it next.
        const pin = pinnedMachine(job.issue.labels);
        if (pin && pin !== this.name) {
          const outcome = await this.executorFor(job).stop(job);
          await this.source.note(job, `sentback:${job.status.attempt}`, `Sent back to ${pin} from the panel. This machine stopped its run here (${outcome}), and ${pin} takes the job from here.`);
          const handed = await this.source.handBack(job, pin);
          if (outcome === "confirmed") await releaseBox(this.executorFor(job), this.source, handed);
          report.stopped.push(key);
          continue;
        }
        const want = IssueSource.stopWanted(job);
        if (want.stop) {
          const outcome = await this.executorFor(job).stop(job);
          await this.source.note(job, `stopped:${job.status.attempt}`, `Stopped because the issue was ${want.why === "closed" ? "closed" : "unlabelled"} (${outcome}).`);
          const stoppedJob = await this.source.moveStage(job, "stopped", `Stopped: issue ${want.why}`);
          // Confirmed stopped: nothing runs in the job's Box any more, so it goes now rather than idling.
          if (outcome === "confirmed") await releaseBox(this.executorFor(job), this.source, stoppedJob);
          report.stopped.push(key);
          continue;
        }
        const applied = await applyEvents(this.gh, this.source, this.executorFor(job), job, await this.readEvents(job));
        report.moved.push(...applied.moved.map((stage) => `${key}:${stage}`));
        job = applied.job;
        // Only a job with an agent running holds a slot. One waiting on the owner or at a PR does not.
        if (takesSlot(job, this.now().getTime())) {
          inFlight++;
        }
        const paused = job.status.pausedUntil;
        if (paused && Date.parse(paused) > this.now().getTime()) {
          this.limitedUntil = Math.max(this.limitedUntil, Date.parse(paused));
          continue;
        }
        if (paused) {
          // The usage limit has reset: carry on in the same session rather than start over.
          job = await this.source.patchStatus(job, { pausedUntil: null });
          const executor = this.executorFor(job);
          await executor.resume(job, "The usage limit has reset. Continue the work from where you stopped and report your stage with `report_stage`.").catch(() => executor.start(job, firstPrompt(job)));
          report.resumed.push(key);
          continue;
        }
        if (stageOfJob(job) === "waiting") {
          const plan = await this.source.replies(job);
          // No free slot: the answer stays with the job and is read again next tick, before queued work.
          if (plan.kind === "resume" && busy < maxInFlight && plan.questionOnly) {
            // A question, not a change: the waiting session answers it and the job stays in waiting.
            // No stage moves, so no implementing or verifying run follows.
            const asked = await this.source.patchStatus(job, { lastReplyId: plan.lastReplyId });
            await this.executorFor(job).resume(asked, answerPrompt(plan.question, plan.answer));
            report.resumed.push(key);
            inFlight++;
            busy++;
          } else if (plan.kind === "resume" && busy < maxInFlight) {
            const resumed = await this.source.moveStage(job, "triage", "Resuming with the owner's answer", { question: null, ask: null, needsSecrets: [], lastReplyId: plan.lastReplyId });
            await this.executorFor(job).resume(resumed, `You asked:\n\n${plan.question}\n\nThe owner answered:\n\n${plan.answer}`);
            report.resumed.push(key);
            // Resumed from waiting, so it now needs a slot like any running job.
            inFlight++;
            busy++;
          }
        }
      } catch (error) {
        report.errors.push(`${key}: ${(error as Error).message}`);
      }
    }

    // Housekeeping runs on the leader only, once for the whole fleet: sweeps, merge watching and intake.
    if (report.leader) {
      await this.sweepBoxes(repos, report);
      await this.sweepBranches(repos, report);
      const watched = await watchMerges(this.gh, this.source, this.config.owners, repos, this.now());
      report.reverted.push(...watched.reverted);
      report.errors.push(...watched.errors);
      // Repos that queue every open issue: label what is not in the factory yet, so existing issues
      // are picked up when the repo is enabled, and new ones as they arrive. Labelling spends no
      // Claude usage, so this runs even while a usage limit holds.
      for (const repo of repos) {
        if (settings.repos[repoKey(repo)]?.intake !== "all") continue;
        try {
          const found = await this.source.intake(repo, INTAKE_PER_TICK);
          if (found.queued.length) (report.intake ??= []).push(`${repoKey(repo)}: queued ${found.queued.map((n) => `#${n}`).join(", ")}${found.waiting ? ` (${found.waiting} more next)` : ""}`);
        } catch (error) {
          report.errors.push(`${repoKey(repo)}: intake: ${(error as Error).message}`);
        }
      }
    }

    // A paused machine finishes what it runs and claims nothing new, its own pinned jobs included.
    if (paused) return report;
    // While the plan's usage limit holds, a PM turn or a new job would only stop on it too.
    if (this.limitedUntil > this.now().getTime()) return report;
    // Ideas go to the PM from the leader only, so two machines never answer the same one.
    if (report.leader) this.thinkAboutIdeas(repos, settings.stageModels.pm ?? settings.models.claude, settings.efforts.claude.pm);

    // Queue paused in the panel: no automatic pickup here, neither a queued job nor a slot-paused
    // one. An issue the owner started by hand (factory:start) is still claimed. Running jobs, jobs
    // waiting on the owner and jobs at a PR carry on untouched.
    // The snapshot above is from the start of this tick, which can be minutes old by now. Re-read the pause before any claim or resume.
    const queueHeld = async () => settings.queuePaused || ((await this.control.queuePaused?.()) ?? false);
    // A repo's queue paused from its lane or Repositories: its queued and slot-paused jobs wait, other repos carry on.
    const repoHeld = async (repo: RepoRef) => settings.repos[repoKey(repo)]?.paused === true || ((await this.control.repoPaused?.(repoKey(repo))) ?? false);

    // Jobs already paused (before this change) resume before any new job is claimed.
    // One cap for all machines: what the others run comes off the same total.
    let slots = maxInFlight - inFlight - presence.busy;
    for (const job of live.filter((j) => stageOfJob(j) === "paused").sort((a, b) => a.issue.number - b.issue.number)) {
      if (slots <= 0 || (await queueHeld())) break;
      if (await repoHeld(job.issue.repo)) continue;
      const key = `${repoKey(job.issue.repo)}#${job.issue.number}`;
      try {
        const resumed = await this.source.moveStage(job, "triage", "Resuming: a slot is free");
        try {
          await this.executorFor(resumed).resume(resumed, "A slot is free again. Continue the work from where you stopped and report your stage with `report_stage`.");
        } catch (error) {
          // Moved to triage with no run behind it: fail it visibly, so it doesn't sit there unnoticed.
          await this.source.fail(resumed, `couldn't resume after the pause: ${(error as Error).message}`);
          throw error;
        }
        report.resumed.push(key);
        slots--;
      } catch (error) {
        report.errors.push(`${key}: resume: ${(error as Error).message}`);
      }
    }
    const free = slots;
    if (free <= 0) return report;
    const blocked: Blocked[] = [];
    const candidates = await this.source.candidates(repos, blocked);
    // A blocked issue never takes a slot: its unqueued dependencies are queued ahead of it instead.
    // Paused queues don't queue anything new, so that waits for the resume too.
    for (const entry of (await queueHeld()) ? [] : blocked) {
      try {
        for (const dep of await this.source.unblock(entry, repos)) (report.queuedDependencies ??= []).push(`${dep} for ${repoKey(entry.issue.repo)}#${entry.issue.number}`);
      } catch (error) {
        report.errors.push(`${repoKey(entry.issue.repo)}#${entry.issue.number}: ${(error as Error).message}`);
      }
    }
    if (blocked.length) report.blocked = blocked.map((b) => `${repoKey(b.issue.repo)}#${b.issue.number} waits for ${b.waitingFor.join(", ")}`);
    let room = free;
    // Started by hand first, then the queue in its usual order.
    const asked = (c: { issue: { labels: readonly string[] } }) => c.issue.labels.includes(ACTION_LABELS.start);
    for (const candidate of [...candidates.filter(asked), ...candidates.filter((c) => !asked(c))]) {
      if (room <= 0) break;
      // A job pinned to another machine waits for it. Otherwise this machine claims only while its claim switch is on.
      const pin = pinnedMachine(candidate.issue.labels);
      if (pin ? pin !== this.name : !presence.claims) continue;
      if (!asked(candidate) && ((await queueHeld()) || (await repoHeld(candidate.issue.repo)))) continue;
      const key = `${repoKey(candidate.issue.repo)}#${candidate.issue.number}`;
      try {
        await this.ensureLabels(candidate.issue.repo);
        const repoSettings = settings.repos[repoKey(candidate.issue.repo)] ?? {};
        const { harness, models } = settings;
        const placement = IssueSource.place(candidate.issue.labels, repoSettings, { harness, executor: settings.executor, model: models[harness], models, stageModels: settings.stageModels, codexStageModels: settings.codexStageModels, harnessEfforts: settings.efforts, budgetUsd: settings.jobBudgetUsd === 0 ? null : (settings.jobBudgetUsd ?? DEFAULT_JOB_BUDGET_USD) });
        // A ChatGPT login serves one Codex run at a time; the job stays queued until a slot frees.
        if (placement.harness === "codex" && codexBusy >= this.config.codexSlots) {
          continue;
        }
        const job = await this.source.claim(candidate, placement);
        room--;
        if (job.status.harness === "codex") codexBusy++;
        try {
          const executor = this.executorFor(job);
          await executor.start(job, firstPrompt(job));
          const boxId = executor.boxId?.(job) ?? null;
          this.running.set(key, boxId ? await this.source.patchStatus(job, { boxId }) : job);
        } catch (error) {
          await this.source.fail(job, `couldn't start: ${(error as Error).message}`);
          throw error;
        }
        report.claimed.push(key);
      } catch (error) {
        // Another machine took this one a moment before us: it's theirs, not an error.
        if (error instanceof ClaimLost) continue;
        report.errors.push(`${key}: ${(error as Error).message}`);
      }
    }
    return report;
  }

  private lastSweep = 0;
  private lastBranchSweep = 0;
  /** Deletes factory branches nothing needs any more, every ten minutes; only the leader sweeps. */
  private async sweepBranches(repos: readonly RepoRef[], report: TickReport) {
    const at = this.now().getTime();
    if (at - this.lastBranchSweep < BRANCH_SWEEP_EVERY_MS) return;
    this.lastBranchSweep = at;
    const swept = await sweepBranches(this.gh, repos);
    report.errors.push(...swept.errors.map((e) => `branch sweep: ${e}`));
    if (swept.deleted.length) console.error(JSON.stringify({ at: this.now().toISOString(), event: "branch:swept", deleted: swept.deleted }));
  }

  /** Deletes Boxes whose job is over, at most every two minutes; only the leader sweeps. */
  private async sweepBoxes(repos: readonly RepoRef[], report: TickReport) {
    const sweeper = this.executors.box as Partial<BoxSweeper>;
    const at = this.now().getTime();
    if (typeof sweeper.factoryBoxes !== "function" || typeof sweeper.deleteBox !== "function" || at - this.lastSweep < SWEEP_EVERY_MS) return;
    this.lastSweep = at;
    try {
      const swept = await sweepBoxes(sweeper as BoxSweeper, this.source, repos, at);
      report.errors.push(...swept.errors.map((e) => `box sweep: ${e}`));
      if (swept.deleted.length) console.error(JSON.stringify({ at: this.now().toISOString(), event: "box:swept", deleted: swept.deleted }));
    } catch (error) {
      // No Box key (a machine that only runs locally), or Upstash unreachable: nothing to sweep this time.
      if ((error as Error).message !== NO_BOX_KEY) console.error(JSON.stringify({ at: this.now().toISOString(), event: "box:sweep-failed", message: (error as Error).message }));
    }
  }

  /** Jobs with a live stage label, open or recently closed (a close is a stop). */
  private async liveJobs(repos: readonly RepoRef[], report: TickReport): Promise<Job[]> {
    const since = new Date(this.now().getTime() - RECENT_MS).toISOString();
    const jobs = new Map<string, Job>();
    const live = new Set(LIVE_STAGES.map(stageLabel));
    for (const repo of repos) {
      // One listing per repo, not one per stage: a machine with many repos reports in quickly.
      for (const issue of await this.gh.recentIssues(repo, since)) {
        if (!issue.labels.some((l) => live.has(l))) continue;
        const key = `${repoKey(repo)}#${issue.number}`;
        if (jobs.has(key)) continue;
        try {
          const job = await this.source.job(repo, issue.number);
          if (job) jobs.set(key, job);
        } catch (error) {
          report.errors.push(`${key}: ${(error as Error).message}`);
        }
      }
    }
    return [...jobs.values()];
  }

  /**
   * Stops agents still running here for an attempt this machine no longer owns: one left running
   * while the machine was removed, then stopped or retried elsewhere from the panel.
   */
  private async stopStrays(live: readonly Job[], report: TickReport) {
    const mineNow = new Set(live.map((j) => `${repoKey(j.issue.repo)}#${j.issue.number}@${j.status.attempt}`));
    // One executor can serve several kinds (tests, or a stand-in for an unavailable one).
    const kinds = new Map<JobExecutor, Executor[]>();
    for (const [kind, impl] of Object.entries(this.executors) as [Executor, JobExecutor][]) kinds.set(impl, [...(kinds.get(impl) ?? []), kind]);
    for (const [impl, served] of kinds) {
      for (const run of (await impl.live?.().catch(() => [])) ?? []) {
        const key = `${repoKey(run.repo)}#${run.number}`;
        if (mineNow.has(`${key}@${run.attempt}`)) continue;
        try {
          const job = await this.source.job(run.repo, run.number);
          if (!job) continue;
          const owned = job.status.orchestrator === this.name && job.status.attempt === run.attempt && served.includes(job.status.executor);
          if (owned && !FINAL_STAGES.includes(stageOfJob(job) ?? "queued")) continue;
          await impl.stop({ ...job, status: { ...job.status, attempt: run.attempt } });
          report.stopped.push(`${key}@a${run.attempt}`);
        } catch (error) {
          report.errors.push(`${key}: ${(error as Error).message}`);
        }
      }
    }
  }

  /**
   * Answers the ideas waiting on the PM in the background, one turn at a time, so ideas never run
   * more Claude sessions at once than one; the next tick picks up anything that came in meanwhile.
   */
  private thinkAboutIdeas(repos: readonly RepoRef[], model: string, effort?: string) {
    if (!this.pm || this.scanningIdeas) return;
    const run = this.pm;
    this.scanningIdeas = (async () => {
      for (const idea of await ideasNeedingReply(this.gh, repos, this.config.owners)) {
        const key = `${repoKey(idea.issue.repo)}#${idea.issue.number}`;
        try {
          await replyToIdea(this.gh, run, idea, model, effort);
        } catch (error) {
          if (error instanceof UsageLimitError) {
            this.limitedUntil = Math.max(this.limitedUntil, error.resetsAt ? Date.parse(error.resetsAt) : this.now().getTime() + LIMIT_WAIT_MS);
            return; // the rest wait for the reset too
          }
          console.error(JSON.stringify({ at: this.now().toISOString(), event: "idea:error", idea: key, message: (error as Error).message }));
        }
      }
    })()
      .catch((error) => console.error(JSON.stringify({ at: this.now().toISOString(), event: "ideas:error", message: (error as Error).message })))
      .finally(() => (this.scanningIdeas = null));
  }
  private scanningIdeas: Promise<void> | null = null;

  /** Resolves once the PM has answered every idea it started on (for tests and shutdown). */
  async ideasSettled() {
    await this.scanningIdeas;
  }

  /** A run's new events. Activity lines go to the panel's live view (best effort); the rest is returned. */
  private async readEvents(job: Job): Promise<AgentEvent[]> {
    const events = await this.executorFor(job).events(job);
    this.usage?.observe(events);
    const at = this.now().toISOString();
    const lines = events.flatMap((e) => (e.kind === "activity" ? [{ at, text: e.text, tool: e.tool, nested: e.nested }] : []));
    if (lines.length && this.control.activity) await this.control.activity(jobKey(job), job.status.attempt, lines.slice(-100)).catch(() => {});
    return events.filter((e) => e.kind !== "activity" && e.kind !== "quota");
  }

  private executorFor(job: Job): JobExecutor {
    return this.executors[job.status.executor];
  }

  /**
   * Reads new run output and applies it, without claiming. It runs every few seconds, so it uses
   * the jobs the last tick read and only goes to GitHub when a run wrote something.
   */
  async pump(): Promise<string[]> {
    const moved: string[] = [];
    for (const [key, cached] of [...this.running]) {
      const events = await this.readEvents(cached);
      if (!events.length) continue;
      const fresh = (await this.source.job(cached.issue.repo, cached.issue.number)) ?? cached;
      const applied = await applyEvents(this.gh, this.source, this.executorFor(fresh), fresh, events);
      this.running.set(key, applied.job);
      moved.push(...applied.moved.map((s) => `${key}:${s}`));
    }
    return moved;
  }

  private leader = false;
  /** Epoch ms until which the Claude plan's usage limit holds, as last seen by a job or a PM turn. */
  private limitedUntil = 0;
  private beaten = false;
  /** Since when the readings in the last heartbeat's nullFields have been missing. */
  private nullSince: string | null = null;
  /** Jobs whose runs are live on this orchestrator, as last read; refreshed each tick. */
  private running = new Map<string, Job>();
  /** Whether an agent or a PM turn is running for this orchestrator right now (as of the last tick). */
  /** A PM turn is running: it's a child of this process, so a restart would cut its answer off. */
  get pmBusy(): boolean {
    return this.scanningIdeas !== null;
  }
  /** Whether an agent is working on a job (they run detached, so a restart doesn't stop them). */
  get jobsBusy(): boolean {
    return this.working > 0;
  }
  get busy(): boolean {
    // A PM turn counts: restarting to update would cut its answer off. A job waiting for the
    // owner doesn't: it has no agent running, and its answer may need the update to be read.
    return this.working > 0 || this.scanningIdeas !== null;
  }

  private async ensureLabels(repo: RepoRef) {
    if (this.labelled.has(repoKey(repo))) return;
    await this.source.syncLabels(repo);
    this.labelled.add(repoKey(repo));
  }
}

const stageOfJob = (job: Job): Stage | undefined => job.status.timeline.at(-1)?.stage;

/** A claimed job that has not reported a stage for this long is not running an agent, so it holds no slot. */
export const QUEUED_STALE_MS = 10 * 60_000;

/** Whether a job holds one of the machine's slots: its agent may be working now. Waiting for the owner, at a PR, or paused for a usage limit does not. */
export const takesSlot = (job: Job, at: number): boolean => {
  const stage = stageOfJob(job);
  if (stage === "waiting" || stage === "pr" || stage === "paused") return false;
  // Claimed but never started: the agent's first stage report comes within minutes. Longer than that, the claim holds nothing.
  if (stage === "queued") {
    const since = Date.parse(job.status.timeline.at(-1)?.at ?? "");
    if (!Number.isNaN(since) && at - since > QUEUED_STALE_MS) return false;
  }
  return !(job.status.pausedUntil && Date.parse(job.status.pausedUntil) > at);
};
