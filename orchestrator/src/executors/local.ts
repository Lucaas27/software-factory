import { spawn, execFile as execFileCb } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, writeFileSync, statSync, readSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { claudeArgs, parseClaudeLine } from "../agents/claude";
import type { AgentEvent } from "../agents/events";
import { MCP_SERVER_NAME } from "../mcp/report";
import type { JobExecutor, RunState } from "../executor";
import { jobKey } from "../executor";
import type { Job } from "../source/issues";

const execFile = promisify(execFileCb);

// Runs Claude Code on this machine, in a git worktree of the repo's local checkout. Each run
// segment (the first prompt, then each resume) writes stream-json to its own file in the job's run
// directory; `events` reads on from a saved offset, so a restart of the orchestrator loses nothing.

export type LocalOptions = {
  /** Local checkouts by owner/name. */
  checkouts: Record<string, string>;
  /** Where run logs and worktrees live. */
  root: string;
  claudeBin?: string;
  /** Command that starts the factory MCP server, such as ["bun", "/path/to/server.ts"]. */
  mcpCommand: string[];
  playbook: string;
  gitIdentity?: { name: string; email: string };
  env?: Record<string, string | undefined>;
};

const stateSchema = z.object({
  pid: z.number().nullable(),
  segments: z.number(),
  offsets: z.record(z.string(), z.number()).default({}),
  sessionId: z.string().nullable().default(null),
  /** Messages sent while the agent was still running, delivered when it ends its turn. */
  queued: z.array(z.string()).default([]),
  /** Set once the exit of a process that never wrote a result has been reported. */
  reportedExit: z.number().nullable().default(null),
  worktree: z.string(),
});
type RunFile = z.infer<typeof stateSchema>;

const alive = (pid: number | null) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export class LocalExecutor implements JobExecutor {
  constructor(private readonly opts: LocalOptions) {}

  private dir(job: Job) {
    const { owner, repo } = job.issue.repo;
    return join(this.opts.root, "runs", `${owner}__${repo}`, `${job.issue.number}`, `a${job.status.attempt}`);
  }
  private read(job: Job): RunFile | null {
    const p = join(this.dir(job), "state.json");
    return existsSync(p) ? stateSchema.parse(JSON.parse(readFileSync(p, "utf8"))) : null;
  }
  private write(job: Job, state: RunFile) {
    writeFileSync(join(this.dir(job), "state.json"), JSON.stringify(state, null, 2));
  }

  private checkout(job: Job) {
    const key = `${job.issue.repo.owner}/${job.issue.repo.repo}`;
    const path = this.opts.checkouts[key];
    if (!path) throw new Error(`no local checkout of ${key}; add it to "checkouts" in the config or run this job in a Box`);
    return path;
  }

  async start(job: Job, prompt: string) {
    const dir = this.dir(job);
    mkdirSync(dir, { recursive: true });
    const checkout = this.checkout(job);
    const { owner, repo } = job.issue.repo;
    const worktree = join(this.opts.root, "worktrees", `${owner}__${repo}`, `${job.issue.number}-a${job.status.attempt}`);
    if (!existsSync(worktree)) {
      await execFile("git", ["-C", checkout, "fetch", "origin", "--prune"]);
      const head = await defaultBranch(checkout);
      mkdirSync(join(worktree, ".."), { recursive: true });
      await execFile("git", ["-C", checkout, "worktree", "add", "--detach", worktree, `origin/${head}`]);
    }
    writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { command: this.opts.mcpCommand[0], args: this.opts.mcpCommand.slice(1) } } }));
    const state: RunFile = this.read(job) ?? { pid: null, segments: 0, offsets: {}, sessionId: null, queued: [], reportedExit: null, worktree };
    this.launch(job, state, prompt, null);
  }

  async resume(job: Job, message: string) {
    const state = this.read(job);
    if (!state) throw new Error(`${jobKey(job)} has no local run to resume`);
    if (alive(state.pid)) {
      // Delivered by `events` once the current turn ends, like a message queued behind a busy thread.
      this.write(job, { ...state, queued: [...state.queued, message] });
      return;
    }
    const session = state.sessionId ?? job.status.sessionId;
    if (!session) throw new Error(`${jobKey(job)} has no session to resume`);
    this.launch(job, state, message, session);
  }

  private launch(job: Job, state: RunFile, prompt: string, resume: string | null) {
    const dir = this.dir(job);
    const segment = state.segments + 1;
    const out = openSync(join(dir, `segment-${segment}.jsonl`), "a");
    const err = openSync(join(dir, `segment-${segment}.err`), "a");
    const id = this.opts.gitIdentity;
    const child = spawn(
      this.opts.claudeBin ?? "claude",
      claudeArgs({ model: job.status.model, prompt, resume, mcpConfig: join(dir, "mcp.json"), appendSystemPrompt: this.opts.playbook }),
      {
        cwd: state.worktree,
        detached: true,
        stdio: ["ignore", out, err],
        env: {
          ...process.env,
          ...this.opts.env,
          ...(id ? { GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email, GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email } : {}),
        },
      },
    );
    child.unref();
    closeSync(out);
    closeSync(err);
    this.write(job, { ...state, pid: child.pid ?? null, segments: segment, reportedExit: null });
  }

  async events(job: Job): Promise<AgentEvent[]> {
    const state = this.read(job);
    if (!state) return [];
    const dir = this.dir(job);
    const events: AgentEvent[] = [];
    let sawResult = false;
    for (let seg = 1; seg <= state.segments; seg++) {
      const file = join(dir, `segment-${seg}.jsonl`);
      if (!existsSync(file)) continue;
      const from = state.offsets[seg] ?? 0;
      const size = statSync(file).size;
      if (size <= from) continue;
      const buf = Buffer.alloc(size - from);
      const fd = openSync(file, "r");
      readSync(fd, buf, 0, buf.length, from);
      closeSync(fd);
      const text = buf.toString("utf8");
      const end = text.lastIndexOf("\n");
      if (end < 0) continue; // no complete line yet
      for (const line of text.slice(0, end).split("\n")) {
        for (const e of parseClaudeLine(line)) {
          if (e.kind === "session") state.sessionId = e.sessionId;
          if (e.kind === "result") sawResult = true;
          events.push(e);
        }
      }
      state.offsets[seg] = from + Buffer.byteLength(text.slice(0, end + 1));
    }
    // A process that died without a result line (crash, kill, out of memory) is reported once.
    if (!sawResult && state.pid && !alive(state.pid) && state.reportedExit !== state.segments && this.lastSegmentLacksResult(job, state)) {
      const errFile = join(dir, `segment-${state.segments}.err`);
      const tail = existsSync(errFile) ? readFileSync(errFile, "utf8").slice(-400).trim() : "";
      events.push({ kind: "result", ok: false, sessionId: state.sessionId, error: `the agent exited without finishing${tail ? `: ${tail}` : ""}` });
      state.reportedExit = state.segments;
    }
    if (state.queued.length && !alive(state.pid) && (state.sessionId ?? job.status.sessionId)) {
      const message = state.queued.join("\n\n---\n\n");
      this.launch(job, { ...state, queued: [] }, message, state.sessionId ?? job.status.sessionId);
      return events;
    }
    this.write(job, state);
    return events;
  }

  private lastSegmentLacksResult(job: Job, state: RunFile) {
    const file = join(this.dir(job), `segment-${state.segments}.jsonl`);
    if (!existsSync(file)) return true;
    return !readFileSync(file, "utf8").split("\n").some((l) => l.includes('"type":"result"'));
  }

  async stop(job: Job) {
    const state = this.read(job);
    if (!state?.pid || !alive(state.pid)) return "confirmed" as const;
    const signal = (sig: NodeJS.Signals) => {
      try {
        process.kill(-state.pid!, sig); // the whole process group: claude and its tools
      } catch {
        try {
          process.kill(state.pid!, sig);
        } catch {}
      }
    };
    signal("SIGINT");
    for (let i = 0; i < 30 && alive(state.pid); i++) await Bun.sleep(1000);
    if (alive(state.pid)) signal("SIGTERM");
    for (let i = 0; i < 10 && alive(state.pid); i++) await Bun.sleep(1000);
    if (alive(state.pid)) signal("SIGKILL");
    await Bun.sleep(500);
    return alive(state.pid) ? ("unconfirmed" as const) : ("confirmed" as const);
  }

  async state(job: Job): Promise<RunState> {
    const state = this.read(job);
    if (!state) return "gone";
    return alive(state.pid) ? "running" : "idle";
  }

  async cleanup(job: Job) {
    const state = this.read(job);
    if (!state || !existsSync(state.worktree)) return;
    const checkout = this.checkout(job);
    await execFile("git", ["-C", checkout, "worktree", "remove", "--force", state.worktree]).catch(() => {});
  }

  /** Run directories on disk, for cleanup. */
  runs(): string[] {
    const base = join(this.opts.root, "runs");
    return existsSync(base) ? readdirSync(base) : [];
  }
}

async function defaultBranch(checkout: string): Promise<string> {
  try {
    const { stdout } = await execFile("git", ["-C", checkout, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    return stdout.trim().replace(/^origin\//, "");
  } catch {
    return "main";
  }
}
