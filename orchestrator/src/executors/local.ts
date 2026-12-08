import { spawn, execFile as execFileCb } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, openSync, closeSync, readFileSync, readdirSync, writeFileSync, statSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { launchEffort, modelFor } from "@factory/shared";
import { claudeArgs } from "../agents/claude";
import { CODEX_WITHHELD, codexArgs } from "../agents/codex";
import { parseLines } from "./stream";
import type { AgentEvent } from "../agents/events";
import { MCP_SERVER_NAME } from "../mcp/report";
import type { JobExecutor, LiveRun, RunState } from "../executor";
import { CRASHED, jobKey } from "../executor";
import { readRecipe, recipePath, setupFailure, setupScript, SETUP_TIMEOUT_MS } from "../recipe";
import { jobSecrets, maskSecrets, secretsNote } from "../secrets";
import type { Job } from "../source/issues";

const execFile = promisify(execFileCb);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Runs Claude Code on this machine, in a git worktree of the repo's local checkout. Each run
// segment (the first prompt, then each resume) writes stream-json to its own file in the job's run
// directory; `events` reads on from a saved offset, so a restart of the orchestrator loses nothing.

export type LocalOptions = {
  /** Local checkouts by owner/name. */
  checkouts: Record<string, string>;
  /** Where run logs and worktrees live. */
  root: string;
  claudeBin?: string;
  /** The Codex CLI, for jobs on the codex harness. */
  codexBin?: string;
  /** Command that starts the factory MCP server, such as ["bun", "/path/to/server.ts"]. */
  mcpCommand: string[];
  playbook: string;
  gitIdentity?: { name: string; email: string };
  env?: Record<string, string | undefined>;
  /**
   * An installation token for repos with no configured checkout: the executor then clones them
   * under root/checkouts and gives git and gh a fresh token on every run.
   */
  githubToken?: () => Promise<string>;
  /**
   * Keeps a finished run's transcript elsewhere (the panel's Storage): called once per file of each
   * segment whose process has exited, gzipped and with known secrets masked. True when kept.
   */
  archive?: (job: Job, name: string, gzipped: Uint8Array) => Promise<boolean>;
  /**
   * The owner's secrets for a repo (owner/name), as environment variables for that repo's agents
   * only. Fetched at every launch and resume, kept in memory, never written to a file.
   */
  repoSecrets?: (repo: string) => Promise<Record<string, string>>;
  /** MCP servers from the owner's Claude config that factory runs still get; KEPT_MCP_SERVERS by default. */
  keepMcpServers?: readonly string[];
};


/** Stitch: UI jobs read designs from it. Every other personal MCP server stays out of factory runs. */
export const KEPT_MCP_SERVERS = ["stitch"] as const;

/**
 * The named servers' definitions from where Claude Code would have found them: a repo's .mcp.json,
 * then the project and user entries of ~/.claude.json. Missing or unreadable files are skipped.
 */
export function keptMcpServers(names: readonly string[], dirs: readonly string[], env: Record<string, string | undefined> = {}): Record<string, unknown> {
  if (!names.length) return {};
  const read = (file: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  type Servers = Record<string, unknown> | undefined;
  const configDir = env.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR;
  const global = read(configDir ? join(configDir, ".claude.json") : join(homedir(), ".claude.json")) as { mcpServers?: Servers; projects?: Record<string, { mcpServers?: Servers }> } | null;
  const sources: Servers[] = [
    ...dirs.map((d) => (read(join(d, ".mcp.json")) as { mcpServers?: Servers } | null)?.mcpServers),
    ...dirs.map((d) => global?.projects?.[d]?.mcpServers),
    global?.mcpServers,
  ];
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const found = sources.find((s) => s && name in s)?.[name];
    if (found) out[name] = found;
  }
  return out;
}

/** How long a run waits to retry its transcript upload after one is refused. */
export const ARCHIVE_RETRY_MS = 10 * 60_000;

const stateSchema = z.object({
  pid: z.number().nullable(),
  segments: z.number(),
  offsets: z.record(z.string(), z.number()).default({}),
  sessionId: z.string().nullable().default(null),
  /** Messages sent while the agent was still running, delivered when it ends its turn. */
  queued: z.array(z.string()).default([]),
  /** Set once the exit of a process that never wrote a result has been reported. */
  reportedExit: z.number().nullable().default(null),
  /** The last cost Claude reported for each session, so a resumed run is charged only what it added. */
  sessionCosts: z.record(z.string(), z.number()).default({}),
  /** Codex reports a thread's token totals so far; what each thread had before its latest run. */
  sessionTotals: z.record(z.string(), z.object({ input: z.number(), output: z.number(), cached: z.number(), cost: z.number() })).default({}),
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

  /**
   * One git operation on a repo's checkout at a time. The product manager's workspace and a job's
   * worktree share the checkout, and two concurrent clones or fetches of it fail on git's locks.
   */
  private readonly gitLocks = new Map<string, Promise<unknown>>();
  private withCheckout<T>(repo: { owner: string; repo: string }, fn: () => Promise<T>): Promise<T> {
    const key = `${repo.owner}/${repo.repo}`;
    const run = (this.gitLocks.get(key) ?? Promise.resolve()).then(fn, fn);
    this.gitLocks.set(key, run.catch(() => undefined));
    return run;
  }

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

  /** The configured checkout, or the managed clone under root/checkouts. */
  private checkoutPath(job: Job): { path: string; managed: boolean } {
    const { owner, repo } = job.issue.repo;
    const configured = this.opts.checkouts[`${owner}/${repo}`];
    if (configured) return { path: configured, managed: false };
    if (!this.opts.githubToken) throw new Error(`no local checkout of ${owner}/${repo}; add it to "checkouts" in the config or run this job in a Box`);
    return { path: join(this.opts.root, "checkouts", owner, repo), managed: true };
  }

  /**
   * Writes the current installation token where the git credential helper and the `gh` shim read
   * it. Installation tokens last an hour, and a cached one may have only minutes left, so a run
   * never gets a token in its environment: `events` calls this on every poll of a live run instead.
   */
  private async refreshToken(): Promise<string> {
    const token = await this.opts.githubToken!();
    const file = join(this.opts.root, "github-token");
    writeFileSync(file, token, { mode: 0o600 });
    chmodSync(file, 0o600);
    chmodSync(file, 0o600);
    const helper = join(this.opts.root, "git-credential.sh");
    writeFileSync(helper, `#!/bin/sh\n[ "$1" = get ] || exit 0\necho username=x-access-token\necho "password=$(cat '${file}')"\n`, { mode: 0o700 });
    return token;
  }

  /**
   * A directory holding a `gh` that reads the token file on every call, for the front of a run's
   * PATH, or null when this machine has no gh. GH_TOKEN itself would be frozen at launch.
   */
  private ghShim(): string | null {
    const bin = join(this.opts.root, "bin");
    const real = findOnPath("gh", process.env.PATH ?? "", bin);
    if (!real) return null;
    mkdirSync(bin, { recursive: true });
    const file = join(this.opts.root, "github-token");
    writeFileSync(join(bin, "gh"), `#!/bin/sh\nGH_TOKEN="$(cat '${file}')" exec '${real}' "$@"\n`, { mode: 0o700 });
    chmodSync(join(bin, "gh"), 0o700);
    return bin;
  }

  private async checkout(job: Job): Promise<string> {
    const { path, managed } = this.checkoutPath(job);
    if (!managed || existsSync(join(path, ".git"))) return path;
    await this.refreshToken();
    const { owner, repo } = job.issue.repo;
    mkdirSync(join(path, ".."), { recursive: true });
    const helper = `!${join(this.opts.root, "git-credential.sh")}`;
    await execFile("git", ["-c", `credential.helper=${helper}`, "clone", `https://github.com/${owner}/${repo}.git`, path]);
    // An empty helper first drops any the user configured globally, so pushes use the App's token.
    await execFile("git", ["-C", path, "config", "--add", "credential.helper", ""]);
    await execFile("git", ["-C", path, "config", "--add", "credential.helper", helper]);
    return path;
  }

  /**
   * A read-only view of the repo for the product manager: a worktree under root/ideas, moved to
   * the latest default branch on every call. A repo with no commits gets an empty folder.
   * `newProject` says there's no code yet, only files like a README, a licence or .github.
   */
  ideaWorkspace(repo: { owner: string; repo: string }): Promise<{ dir: string; newProject: boolean }> {
    return this.withCheckout(repo, () => this.prepareIdeaWorkspace(repo));
  }

  private async prepareIdeaWorkspace(repo: { owner: string; repo: string }): Promise<{ dir: string; newProject: boolean }> {
    const job = { issue: { repo } } as Job;
    const checkout = await this.checkout(job);
    if (this.checkoutPath(job).managed) await this.refreshToken();
    await execFile("git", ["-C", checkout, "fetch", "origin", "--prune"]);
    const worktree = join(this.opts.root, "ideas", `${repo.owner}__${repo.repo}`);
    const { stdout: branches } = await execFile("git", ["-C", checkout, "for-each-ref", "--format=%(refname)", "refs/remotes/origin"]);
    if (!branches.trim()) {
      mkdirSync(worktree, { recursive: true });
      return { dir: worktree, newProject: true };
    }
    const head = await defaultBranch(checkout);
    if (!existsSync(join(worktree, ".git"))) {
      rmSync(worktree, { recursive: true, force: true });
      mkdirSync(join(worktree, ".."), { recursive: true });
      await execFile("git", ["-C", checkout, "worktree", "prune"]);
      await execFile("git", ["-C", checkout, "worktree", "add", "--detach", worktree, `origin/${head}`]);
    } else await execFile("git", ["-C", worktree, "checkout", "--detach", "--force", `origin/${head}`]);
    const { stdout: files } = await execFile("git", ["-C", worktree, "ls-tree", "-r", "--name-only", "HEAD"]);
    return { dir: worktree, newProject: !files.split("\n").some((f) => f && !isBoilerplate(f)) };
  }

  /** The env an agent gets: the orchestrator's, plus the Claude token synced from the panel. */
  agentEnv(): Record<string, string | undefined> {
    return { ...process.env, ...this.opts.env };
  }

  async start(job: Job, prompt: string) {
    const dir = this.dir(job);
    mkdirSync(dir, { recursive: true });
    const { owner, repo } = job.issue.repo;
    const worktree = join(this.opts.root, "worktrees", `${owner}__${repo}`, `${job.issue.number}-a${job.status.attempt}`);
    await this.withCheckout(job.issue.repo, async () => {
      const checkout = await this.checkout(job);
      if (existsSync(worktree)) return;
      if (this.checkoutPath(job).managed) await this.refreshToken();
      await execFile("git", ["-C", checkout, "fetch", "origin", "--prune"]);
      const head = await defaultBranch(checkout);
      mkdirSync(join(worktree, ".."), { recursive: true });
      await execFile("git", ["-C", checkout, "worktree", "add", "--detach", worktree, `origin/${head}`]);
    });
    const state: RunFile = this.read(job) ?? { pid: null, segments: 0, offsets: {}, sessionId: null, queued: [], reportedExit: null, sessionCosts: {}, sessionTotals: {}, worktree };
    await this.runSetup(job, worktree);
    await this.launch(job, state, prompt, null);
  }

  /** Runs the repo's setup commands (`.factory/setup.json`) in the worktree before the agent starts. */
  private async runSetup(job: Job, worktree: string) {
    const recipe = readRecipe(worktree);
    if (!recipe?.setup.length) return;
    // Like `verify`, setup gets no repo secrets: it installs tools, it doesn't call the services.
    const env = { ...process.env, ...this.opts.env } as Record<string, string | undefined>;
    const script = setupScript(recipe, recipePath(recipe, env.HOME ?? homedir()));
    const log = join(this.dir(job), "setup.log");
    const child = Bun.spawn(["bash", "-c", script], { cwd: worktree, env: env as Record<string, string>, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => child.kill("SIGKILL"), SETUP_TIMEOUT_MS);
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    const exitCode = await child.exited;
    clearTimeout(timer);
    const result = { code: child.signalCode ? `killed by ${child.signalCode}` : exitCode, output: `${out}${err}`.slice(-64 * 1024) };
    writeFileSync(log, result.output);
    if (result.code !== 0) throw setupFailure(result.code, result.output);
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
    await this.launch(job, state, message, session);
  }

  /** Fails a Codex job with a clear reason when this machine has no Codex login (`codex login`). */
  private async requireCodexLogin(bin: string, env: Record<string, string | undefined>) {
    if (env.CODEX_API_KEY) return;
    try {
      await execFile(bin, ["login", "status"], { env: env as NodeJS.ProcessEnv, timeout: 30_000 });
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      throw new Error(missing ? `the Codex CLI (${bin}) isn't installed on this machine: run \`npm i -g @openai/codex\`, then \`codex login\`` : "Codex isn't logged in on this machine: run `codex login` here and sign in with your ChatGPT account");
    }
  }

  private secretsFor(job: Job): Promise<Record<string, string>> {
    return jobSecrets(this.opts.repoSecrets, job);
  }

  private async launch(job: Job, state: RunFile, prompt: string, resume: string | null) {
    const dir = this.dir(job);
    // git and gh read the token file (credential helper, gh shim), which `events` keeps fresh.
    let gh: Record<string, string> = {};
    if (this.checkoutPath(job).managed) {
      await this.refreshToken();
      const bin = this.ghShim();
      gh = bin ? { PATH: `${bin}:${process.env.PATH ?? ""}` } : {};
    }
    const segment = state.segments + 1;
    const id = this.opts.gitIdentity;
    const model = modelFor(job.status, job.status.timeline.at(-1)?.stage);
    const effort = launchEffort(job.status, job.status.timeline.at(-1)?.stage);
    // The report tool tells the agent to end its turn when the next stage runs on another model.
    const mcpEnv = { FACTORY_MODEL: job.status.model, FACTORY_STAGE_MODELS: JSON.stringify(job.status.stageModels), FACTORY_RUN_MODEL: model, FACTORY_EFFORTS: JSON.stringify(job.status.efforts), ...(effort ? { FACTORY_RUN_EFFORT: effort } : {}) };
    const secrets = await this.secretsFor(job);
    if (resume === null && Object.keys(secrets).length) prompt = `${prompt}\n\n${secretsNote(Object.keys(secrets))}`;
    const env: Record<string, string | undefined> = {
      ...process.env,
      ...secrets,
      // verify runs the repo's whole check suite, which can take a while.
      MCP_TOOL_TIMEOUT: "1800000",
      // A command's output is re-read on every later turn; the playbook asks for filtered output, this caps the rest.
      BASH_MAX_OUTPUT_LENGTH: "15000",
      ...this.opts.env,
      ...gh,
      ...(id ? { GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email, GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email } : {}),
    };
    // The toolchain the repo's setup installed (`path` in .factory/setup.json) comes first.
    let recipe = null;
    try {
      recipe = readRecipe(state.worktree);
    } catch {
      // A malformed recipe already failed the job's setup; a resume shouldn't fail on it again.
    }
    const extra = recipePath(recipe, env.HOME ?? homedir());
    if (extra.length) env.PATH = [...extra, env.PATH ?? ""].join(":");
    let bin: string;
    let args: string[];
    if (job.status.harness === "codex") {
      // The ChatGPT login lives in CODEX_HOME on this machine; the factory neither reads nor stores it.
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      bin = this.opts.codexBin ?? "codex";
      await this.requireCodexLogin(bin, env);
      const forwardEnv = Object.keys(env).filter((k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && env[k] !== undefined && !CODEX_WITHHELD.test(k));
      args = codexArgs({ model, effort, prompt, resume, playbook: this.opts.playbook, mcpServer: { command: this.opts.mcpCommand, env: mcpEnv, forwardEnv } });
    } else {
      // Runs load only these servers (see ISOLATION_ARGS); kept ones may carry the owner's keys.
      const kept = keptMcpServers(this.opts.keepMcpServers ?? KEPT_MCP_SERVERS, [state.worktree, this.checkoutPath(job).path], this.opts.env);
      const mcp = { mcpServers: { ...kept, [MCP_SERVER_NAME]: { command: this.opts.mcpCommand[0], args: this.opts.mcpCommand.slice(1), env: mcpEnv } } };
      writeFileSync(join(dir, "mcp.json"), JSON.stringify(mcp), { mode: 0o600 });
      bin = this.opts.claudeBin ?? "claude";
      args = claudeArgs({ model, effort, prompt, resume, mcpConfig: join(dir, "mcp.json"), appendSystemPrompt: this.opts.playbook });
    }
    const out = openSync(join(dir, `segment-${segment}.jsonl`), "a");
    const err = openSync(join(dir, `segment-${segment}.err`), "a");
    const child = spawn(bin, args, { cwd: state.worktree, detached: true, stdio: ["ignore", out, err], env });
    child.unref();
    closeSync(out);
    closeSync(err);
    this.write(job, { ...state, pid: child.pid ?? null, segments: segment, reportedExit: null });
  }

  private archiving = new Set<string>();
  /** After a refused upload, a run's transcripts wait this long before the next try (events are read every few seconds). */
  private archiveRetryAt = new Map<string, number>();

  /**
   * Sends each finished segment's output (and the setup log) to `archive` once. A segment is
   * finished when no process runs for the job, since every launch writes a new segment.
   */
  private async archiveFinished(job: Job, state: RunFile) {
    const archive = this.opts.archive;
    const dir = this.dir(job);
    if (!archive || alive(state.pid) || this.archiving.has(dir) || (this.archiveRetryAt.get(dir) ?? 0) > Date.now()) return;
    this.archiving.add(dir);
    try {
      const doneFile = join(dir, "archived.json");
      const done = new Set<string>(existsSync(doneFile) ? (JSON.parse(readFileSync(doneFile, "utf8")) as string[]) : []);
      const names = ["setup.log", ...Array.from({ length: state.segments }, (_, i) => [`segment-${i + 1}.jsonl`, `segment-${i + 1}.err`]).flat()];
      for (const name of names) {
        const file = join(dir, name);
        if (done.has(name) || !existsSync(file) || statSync(file).size === 0) continue;
        const gzipped = Bun.gzipSync(new TextEncoder().encode(maskSecrets(readFileSync(file, "utf8"))));
        if (!(await archive(job, `${name}.gz`, gzipped))) {
          this.archiveRetryAt.set(dir, Date.now() + ARCHIVE_RETRY_MS);
          return;
        }
        done.add(name);
        writeFileSync(doneFile, JSON.stringify([...done]));
      }
    } catch (error) {
      console.error(JSON.stringify({ event: "transcript:archive-failed", job: jobKey(job), message: (error as Error).message }));
    } finally {
      this.archiving.delete(dir);
    }
  }

  async events(job: Job): Promise<AgentEvent[]> {
    const state = this.read(job);
    if (!state) return [];
    void this.archiveFinished(job, state);
    // A run can outlive the token it started with; keep the file its git and gh read current.
    if (alive(state.pid) && this.checkoutPath(job).managed) {
      await this.refreshToken().catch((error) => console.error(JSON.stringify({ event: "github-token:refresh-failed", job: jobKey(job), message: (error as Error).message })));
    }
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
      const read = parseLines(job, state, text.slice(0, end));
      events.push(...read.events);
      sawResult ||= read.sawResult;
      state.offsets[seg] = from + Buffer.byteLength(text.slice(0, end + 1));
    }
    // A process that died without a result line (crash, kill, out of memory) is reported once.
    if (!sawResult && state.pid && !alive(state.pid) && state.reportedExit !== state.segments && this.lastSegmentLacksResult(job, state)) {
      const errFile = join(dir, `segment-${state.segments}.err`);
      const tail = existsSync(errFile) ? readFileSync(errFile, "utf8").slice(-400).trim() : "";
      events.push({ kind: "result", ok: false, sessionId: state.sessionId, error: `${CRASHED}${tail ? `: ${tail}` : ""}` });
      state.reportedExit = state.segments;
    }
    if (state.queued.length && !alive(state.pid) && (state.sessionId ?? job.status.sessionId)) {
      const message = state.queued.join("\n\n---\n\n");
      await this.launch(job, { ...state, queued: [] }, message, state.sessionId ?? job.status.sessionId);
      return events;
    }
    this.write(job, state);
    return events;
  }

  private lastSegmentLacksResult(job: Job, state: RunFile) {
    const file = join(this.dir(job), `segment-${state.segments}.jsonl`);
    if (!existsSync(file)) return true;
    const ended = job.status.harness === "codex" ? /"type":"turn\.(completed|failed)"/ : /"type":"result"/;
    return !readFileSync(file, "utf8").split("\n").some((l) => ended.test(l));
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

  async live(): Promise<LiveRun[]> {
    const runs = join(this.opts.root, "runs");
    if (!existsSync(runs)) return [];
    const out: LiveRun[] = [];
    const dirs = (p: string) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const repoDir of dirs(runs)) {
      const [owner, repo] = repoDir.split("__");
      if (!owner || !repo) continue;
      for (const number of dirs(join(runs, repoDir))) {
        for (const a of dirs(join(runs, repoDir, number))) {
          const file = join(runs, repoDir, number, a, "state.json");
          if (!/^a\d+$/.test(a) || !existsSync(file)) continue;
          const state = stateSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
          if (state.success && alive(state.data.pid)) out.push({ repo: { owner, repo }, number: Number(number), attempt: Number(a.slice(1)) });
        }
      }
    }
    return out;
  }

  async state(job: Job): Promise<RunState> {
    const state = this.read(job);
    if (!state) return "gone";
    return alive(state.pid) ? "running" : "idle";
  }

  async cleanup(job: Job) {
    const state = this.read(job);
    if (!state || !existsSync(state.worktree)) return;
    const { path: checkout } = this.checkoutPath(job);
    await this.withCheckout(job.issue.repo, () => execFile("git", ["-C", checkout, "worktree", "remove", "--force", state.worktree])).catch(() => {});
  }

  async readFile(job: Job, path: string) {
    const state = this.read(job);
    if (!state) throw new Error(`${jobKey(job)} has no local run`);
    // Screenshots can live anywhere the agent wrote them, but only as image files of sane size.
    const full = resolve(state.worktree, path);
    if (!/\.(png|jpe?g|gif|webp)$/i.test(full)) throw new Error(`${path} isn't an image`);
    if (statSync(full).size > MAX_FILE_BYTES) throw new Error(`${path} is over 5 MB`);
    return new Uint8Array(readFileSync(full));
  }

  /** Run directories on disk, for cleanup. */
  runs(): string[] {
    const base = join(this.opts.root, "runs");
    return existsSync(base) ? readdirSync(base) : [];
  }
}

/** Files a new repo starts with, which say nothing about the code. */
export function isBoilerplate(path: string): boolean {
  const name = path.split("/").at(-1)!.toLowerCase();
  return path.startsWith(".github/") || /^(readme|license|licence|copying|contributing|code_of_conduct|security)(\.[\w]+)?$/.test(name) || [".gitignore", ".gitattributes", ".editorconfig"].includes(name);
}

async function defaultBranch(checkout: string): Promise<string> {
  const read = async () => (await execFile("git", ["-C", checkout, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).stdout.trim().replace(/^origin\//, "");
  try {
    return await read();
  } catch {
    // A clone of a then-empty repo never learns origin's HEAD; ask once the repo has commits.
    try {
      await execFile("git", ["-C", checkout, "remote", "set-head", "origin", "--auto"]);
      return await read();
    } catch {
      return "main";
    }
  }
}

/** The first executable `name` on PATH outside `skip` (the shim's own directory). */
export function findOnPath(name: string, path: string, skip: string): string | null {
  for (const dir of path.split(":")) {
    if (!dir || resolve(dir) === resolve(skip)) continue;
    const candidate = join(dir, name);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}
