import { loadavg } from "node:os";
import { FINAL_STAGES, STAGES, stageLabel, type Stage } from "@factory/shared";
import type { Config } from "./config";
import { Control } from "./control";
import type { JobExecutor } from "./executor";
import { parseRepo, repoKey, type GitHubPort, type RepoRef } from "./github/port";
import { IssueSource, type Job } from "./source/issues";

// One pass of the orchestrator: renew the lease and heartbeat, act on jobs in flight (stops,
// answers), then claim new work into free slots. A pass is safe to repeat at any point.

const LIVE_STAGES = STAGES.filter((s) => !FINAL_STAGES.includes(s));
const RECENT_MS = 7 * 24 * 60 * 60_000;

export type TickReport = { leader: boolean; claimed: string[]; stopped: string[]; resumed: string[]; errors: string[] };

export class Orchestrator {
  private readonly control: Control;
  private readonly source: IssueSource;
  private readonly labelled = new Set<string>();

  constructor(
    private readonly gh: GitHubPort,
    private readonly config: Config,
    private readonly executor: JobExecutor,
    private readonly name: string,
    private readonly version = "0.0.0",
    private readonly now: () => Date = () => new Date(),
  ) {
    this.control = new Control(gh, parseRepo(config.controlRepo));
    this.source = new IssueSource(gh, config.owners, name, now);
  }

  async tick(): Promise<TickReport> {
    const report: TickReport = { leader: false, claimed: [], stopped: [], resumed: [], errors: [] };
    report.leader = await this.control.acquireLease(this.name, this.now().getTime());
    const settings = await this.control.settings();
    const repos = (await this.gh.repos()).filter((r) => settings.repos[repoKey(r)]?.enabled !== false);
    const live = report.leader ? await this.liveJobs(repos, report) : [];
    await this.control.beat({
      name: this.name,
      placement: this.config.placement,
      at: this.now().toISOString(),
      inFlight: live.length,
      maxInFlight: this.config.maxInFlight,
      load: loadavg()[0] ?? null,
      version: this.version,
    });
    if (!report.leader) return report;

    let inFlight = 0;
    for (const job of live) {
      const key = `${repoKey(job.issue.repo)}#${job.issue.number}`;
      try {
        const want = IssueSource.stopWanted(job);
        if (want.stop) {
          const outcome = await this.executor.stop(job);
          await this.source.note(job, `stopped:${job.status.attempt}`, `Stopped because the issue was ${want.why === "closed" ? "closed" : "unlabelled"} (${outcome}).`);
          await this.source.moveStage(job, "stopped", `Stopped: issue ${want.why}`);
          report.stopped.push(key);
          continue;
        }
        inFlight++;
        if (stageOfJob(job) === "waiting") {
          const plan = await this.source.replies(job);
          if (plan.kind === "resume") {
            const resumed = await this.source.moveStage(job, "triage", "Resuming with the owner's answer", { question: null, lastReplyId: plan.lastReplyId });
            await this.executor.resume(resumed, `You asked:\n\n${plan.question}\n\nThe owner answered:\n\n${plan.answer}`);
            report.resumed.push(key);
          }
        }
      } catch (error) {
        report.errors.push(`${key}: ${(error as Error).message}`);
      }
    }

    const free = this.config.maxInFlight - inFlight;
    if (free <= 0) return report;
    for (const candidate of (await this.source.candidates(repos)).slice(0, free)) {
      const key = `${repoKey(candidate.issue.repo)}#${candidate.issue.number}`;
      try {
        await this.ensureLabels(candidate.issue.repo);
        const repoSettings = settings.repos[repoKey(candidate.issue.repo)] ?? {};
        const d = this.config.defaults;
        const harness = settings.harness ?? d.harness;
        const models = { claude: settings.models.claude ?? d.models.claude, codex: settings.models.codex ?? d.models.codex };
        const placement = IssueSource.place(candidate.issue.labels, repoSettings, { harness, executor: settings.executor ?? d.executor, model: models[harness], models });
        const job = await this.source.claim(candidate, placement);
        await this.executor.start(job);
        report.claimed.push(key);
      } catch (error) {
        report.errors.push(`${key}: ${(error as Error).message}`);
      }
    }
    return report;
  }

  /** Jobs with a live stage label, open or recently closed (a close is a stop). */
  private async liveJobs(repos: readonly RepoRef[], report: TickReport): Promise<Job[]> {
    const since = new Date(this.now().getTime() - RECENT_MS).toISOString();
    const jobs = new Map<string, Job>();
    for (const repo of repos) {
      for (const stage of LIVE_STAGES) {
        for (const issue of await this.gh.issuesWithLabel(repo, stageLabel(stage), { state: "all", since })) {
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
    }
    return [...jobs.values()];
  }

  private async ensureLabels(repo: RepoRef) {
    if (this.labelled.has(repoKey(repo))) return;
    await this.source.syncLabels(repo);
    this.labelled.add(repoKey(repo));
  }
}

const stageOfJob = (job: Job): Stage | undefined => job.status.timeline.at(-1)?.stage;
