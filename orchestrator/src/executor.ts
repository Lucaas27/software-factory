import type { AgentEvent } from "./agents/events";

/** The error an executor reports for a run whose process died without finishing. */
export const CRASHED = "the agent exited without finishing";
import type { Job } from "./source/issues";

// How the loop drives agent work. Each executor runs the harness CLI somewhere (this machine, an
// Upstash Box) with its output going to a file, and hands the loop the events written since the
// last read, so an orchestrator restart loses nothing.

export type RunState = "running" | "idle" | "gone";

export interface JobExecutor {
  /** Prepares the workspace and starts the job's first run with the prompt. */
  start(job: Job, prompt: string): Promise<void>;
  /** Continues the job's session with a message, such as the owner's answer. */
  resume(job: Job, message: string): Promise<void>;
  /** Events the run wrote since the last call. */
  events(job: Job): Promise<AgentEvent[]>;
  /** Stops whatever runs for the job; resolves once it has settled or given up. */
  stop(job: Job): Promise<"confirmed" | "unconfirmed">;
  state(job: Job): Promise<RunState>;
  /** Removes the job's workspace or sandbox. */
  cleanup(job: Job): Promise<void>;
  /** A file the agent made in its workspace, such as a screenshot; the path may be relative to it. */
  readFile?(job: Job, path: string): Promise<Uint8Array>;
  /** The sandbox the job runs in, when it isn't this machine. */
  boxId?(job: Job): string | null;
  /** Runs with a live agent on this machine, whichever job they belong to. */
  live?(): Promise<LiveRun[]>;
}

export type LiveRun = { repo: { owner: string; repo: string }; number: number; attempt: number };

export const jobKey = (job: Pick<Job, "issue">) => `${job.issue.repo.owner}/${job.issue.repo.repo}#${job.issue.number}`;

/** Records calls and replays scripted events; for tests and for executors not built yet. */
export class NullExecutor implements JobExecutor {
  readonly started: { key: string; prompt: string }[] = [];
  readonly resumed: { key: string; message: string }[] = [];
  readonly stopped: string[] = [];
  readonly cleaned: string[] = [];
  /** Test helper: the Box id `boxId` reports. */
  boxId?: (job: Job) => string | null;
  /** Test helper: runs `live` reports. */
  live?: () => Promise<LiveRun[]>;
  readonly queued = new Map<string, AgentEvent[]>();
  running = new Set<string>();
  /** Files `readFile` returns, by path. */
  readonly files = new Map<string, Uint8Array>();
  async readFile(_job: Job, path: string) {
    const f = this.files.get(path);
    if (!f) throw new Error(`no file ${path}`);
    return f;
  }
  /** Test helper: events the next `events` call returns for a job. */
  emit(key: string, ...events: AgentEvent[]) {
    this.queued.set(key, [...(this.queued.get(key) ?? []), ...events]);
  }
  async start(job: Job, prompt: string) {
    this.started.push({ key: jobKey(job), prompt });
  }
  async resume(job: Job, message: string) {
    this.resumed.push({ key: jobKey(job), message });
  }
  async events(job: Job) {
    const out = this.queued.get(jobKey(job)) ?? [];
    this.queued.delete(jobKey(job));
    return out;
  }
  async stop(job: Job) {
    this.stopped.push(jobKey(job));
    return "confirmed" as const;
  }
  async state(job: Job) {
    return this.running.has(jobKey(job)) ? ("running" as const) : ("idle" as const);
  }
  async cleanup(job: Job) {
    this.cleaned.push(jobKey(job));
  }
}

/** An executor this install can't use yet; starting a job on it fails the job with the reason. */
export class UnavailableExecutor implements JobExecutor {
  constructor(private readonly reason: string) {}
  async start(): Promise<void> {
    throw new Error(this.reason);
  }
  async resume(): Promise<void> {
    throw new Error(this.reason);
  }
  async events() {
    return [];
  }
  async stop() {
    return "confirmed" as const;
  }
  async state() {
    return "gone" as const;
  }
  async cleanup() {}
}
