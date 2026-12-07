import type { Job } from "./source/issues";

// How the loop drives agent work. Milestone 3 adds the local Claude Code executor and milestone 5
// the Upstash Box one; until then the NullExecutor leaves claimed jobs queued.

export type RunState = "running" | "idle" | "gone";

export interface JobExecutor {
  /** Starts the job's first run; returns once the run is underway. */
  start(job: Job): Promise<void>;
  /** Continues the job's session with a message, such as the owner's answer. */
  resume(job: Job, message: string): Promise<void>;
  /** Stops whatever runs for the job; resolves once it has settled or given up. */
  stop(job: Job): Promise<"confirmed" | "unconfirmed">;
  state(job: Job): Promise<RunState>;
  /** Removes the job's workspace or sandbox. */
  cleanup(job: Job): Promise<void>;
}

export class NullExecutor implements JobExecutor {
  readonly started: string[] = [];
  readonly resumed: { key: string; message: string }[] = [];
  readonly stopped: string[] = [];
  private readonly key = (job: Job) => `${job.issue.repo.owner}/${job.issue.repo.repo}#${job.issue.number}`;
  async start(job: Job) {
    this.started.push(this.key(job));
  }
  async resume(job: Job, message: string) {
    this.resumed.push({ key: this.key(job), message });
  }
  async stop(job: Job) {
    this.stopped.push(this.key(job));
    return "confirmed" as const;
  }
  async state() {
    return "idle" as const;
  }
  async cleanup() {}
}
