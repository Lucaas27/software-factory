import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { modelFor } from "@factory/shared";
import { claudeArgs } from "../agents/claude";
import type { AgentEvent } from "../agents/events";
import { MCP_SERVER_NAME } from "../mcp/report";
import type { JobExecutor, RunState } from "../executor";
import { CRASHED, jobKey } from "../executor";
import { jobSecrets, secretsNote } from "../secrets";
import type { Job } from "../source/issues";
import { parseLines } from "./stream";

// Runs Claude Code in an Upstash Box, one Box per job. The orchestrator drives it through the Box
// API only: it clones the repo with a short-lived GitHub App token, installs the CLIs, starts
// `claude -p` as a background process whose stream-json goes to files in the Box, and reads those
// files on from a saved offset. The offsets live here, so an orchestrator restart loses nothing and
// a Box keeps running while the orchestrator is down. The subscription token (CLAUDE_CODE_OAUTH_TOKEN)
// is what the agent signs in with, as on a machine.

/** The part of a Box this executor uses; the real one wraps @upstash/box, tests use a stand-in. */
export interface BoxHandle {
  id: string;
  /** Runs a shell command to completion. */
  exec(command: string): Promise<{ exitCode: number; stdout: string }>;
  /** Up to `length` bytes of a file from `offset`, or null when the file isn't there. */
  readText(path: string, offset: number, length: number): Promise<string | null>;
  readBytes(path: string): Promise<Uint8Array>;
  write(path: string, content: string): Promise<void>;
  delete(): Promise<void>;
}
export interface BoxApi {
  create(opts: { name: string; size: "small" | "medium" | "large"; labels: string[] }): Promise<BoxHandle>;
  /** The Box, woken if it paused, or null when it no longer exists. */
  get(id: string): Promise<BoxHandle | null>;
}

export type BoxOptions = {
  api: BoxApi;
  size?: "small" | "medium" | "large";
  /** Source of the factory MCP server (`report_stage`, `verify`...), a bundled JS file the Box runs with bun. */
  mcpSource: () => Promise<string>;
  playbook: string;
  /** Where run state lives on this machine. */
  root: string;
  gitIdentity?: { name: string; email: string };
  /** The orchestrator's agent environment: the Claude token. Read at every launch, so a new token applies at once. */
  env?: Record<string, string | undefined>;
  githubToken: () => Promise<string>;
  repoSecrets?: (repo: string) => Promise<Record<string, string>>;
  now?: () => number;
  /** How long `stop` waits after each signal (SIGINT, then SIGTERM) before the next; 10 s by default. */
  stopGraceMs?: number;
};

const HOME = "/workspace/home";
const FACTORY = `${HOME}/.factory`;
const REPO = `${HOME}/repo`;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const READ_CHUNK = 4 * 1024 * 1024;
const TOKEN_EVERY_MS = 5 * 60_000;
const PROMPT = "\u0000prompt";
const PLAYBOOK = "\u0000playbook";

const stateSchema = z.object({
  boxId: z.string(),
  segments: z.number().default(0),
  offsets: z.record(z.string(), z.number()).default({}),
  sessionId: z.string().nullable().default(null),
  queued: z.array(z.string()).default([]),
  reportedExit: z.number().nullable().default(null),
  /** Segments whose output carried a result line. */
  resultSegments: z.array(z.number()).default([]),
  sessionCosts: z.record(z.string(), z.number()).default({}),
  sessionTotals: z.record(z.string(), z.object({ input: z.number(), output: z.number(), cached: z.number(), cost: z.number() })).default({}),
});
type BoxState = z.infer<typeof stateSchema>;

/** Single-quotes a value for sh. */
export const sq = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

/** Why a Box job can't start here, or null. */
export const NO_BOX_KEY = "No Upstash Box API key: add one in the panel's Settings → Connections, or run this job on a machine with `runs-on:local`";
export const BOX_NO_CODEX = "Codex jobs can't run in an Upstash Box (its ChatGPT login lives on a machine); this job runs with the Claude harness or on a machine";

export class BoxExecutor implements JobExecutor {
  private readonly tokenAt = new Map<string, number>();
  private readonly handles = new Map<string, BoxHandle>();
  constructor(private readonly opts: BoxOptions) {}

  private dir(job: Job) {
    const { owner, repo } = job.issue.repo;
    return join(this.opts.root, "runs", `${owner}__${repo}`, `${job.issue.number}`, `a${job.status.attempt}`);
  }
  private read(job: Job): BoxState | null {
    const p = join(this.dir(job), "box.json");
    return existsSync(p) ? stateSchema.parse(JSON.parse(readFileSync(p, "utf8"))) : null;
  }
  private write(job: Job, state: BoxState) {
    mkdirSync(this.dir(job), { recursive: true });
    writeFileSync(join(this.dir(job), "box.json"), JSON.stringify(state, null, 2));
  }

  /** The id of the job's Box, for the status comment. */
  boxId(job: Job): string | null {
    return this.read(job)?.boxId ?? null;
  }

  private async box(job: Job, state: BoxState): Promise<BoxHandle> {
    const cached = this.handles.get(state.boxId);
    if (cached) return cached;
    const box = await this.opts.api.get(state.boxId);
    if (!box) throw new Error(`${jobKey(job)}'s Box (${state.boxId}) no longer exists`);
    this.handles.set(state.boxId, box);
    return box;
  }

  /** Writes the current installation token where git's credential helper and the `gh` shim read it. */
  private async refreshToken(box: BoxHandle, force = false) {
    const last = this.tokenAt.get(box.id) ?? 0;
    const now = (this.opts.now ?? Date.now)();
    if (!force && now - last < TOKEN_EVERY_MS) return;
    await box.write(`${FACTORY}/github-token`, await this.opts.githubToken());
    this.tokenAt.set(box.id, now);
  }

  async start(job: Job, prompt: string) {
    if (job.status.harness === "codex") throw new Error(BOX_NO_CODEX);
    const { owner, repo } = job.issue.repo;
    let state = this.read(job);
    let box: BoxHandle;
    if (state) box = await this.box(job, state);
    else {
      box = await this.opts.api.create({ name: `factory-${repo}-${job.issue.number}-a${job.status.attempt}`.slice(0, 60), size: this.opts.size ?? "small", labels: ["factory"] });
      this.handles.set(box.id, box);
      state = stateSchema.parse({ boxId: box.id });
      this.write(job, state);
    }
    await this.prepare(box, job);
    void owner;
    await this.launch(job, state, box, prompt, null);
  }

  /** Installs what the agent needs, writes the helper scripts and clones the repo. Safe to run again. */
  private async prepare(box: BoxHandle, job: Job) {
    const { owner, repo } = job.issue.repo;
    const id = this.opts.gitIdentity;
    await box.write(`${FACTORY}/mcp-server.js`, await this.opts.mcpSource());
    await box.write(`${FACTORY}/playbook.md`, this.opts.playbook);
    await box.write(`${FACTORY}/git-credential.sh`, `#!/bin/sh\n[ "$1" = get ] || exit 0\necho username=x-access-token\necho "password=$(cat ${FACTORY}/github-token)"\n`);
    await this.refreshToken(box, true);
    const helper = `!sh ${FACTORY}/git-credential.sh`;
    const setup = [
      "set -e",
      `cd ${HOME}`,
      `mkdir -p ${FACTORY}/bin`,
      "need() { command -v \"$1\" >/dev/null 2>&1; }",
      "need claude || npm i -g @anthropic-ai/claude-code || sudo -n npm i -g @anthropic-ai/claude-code",
      "need bun || npm i -g bun || sudo -n npm i -g bun",
      "need gh || sudo -n apt-get install -y -q gh || true",
      // A gh that reads the token file on every call: the token in the environment would be frozen at launch.
      `REAL=$(command -v gh || true); if [ -n "$REAL" ]; then printf '#!/bin/sh\\nGH_TOKEN="$(cat ${FACTORY}/github-token)" exec %s "$@"\\n' "$REAL" > ${FACTORY}/bin/gh; chmod 755 ${FACTORY}/bin/gh; fi`,
      `if [ ! -d ${REPO}/.git ]; then git -c credential.helper=${sq(helper)} clone https://github.com/${owner}/${repo}.git ${REPO}; fi`,
      // An empty helper first drops any the image configured, so pushes use the App's token.
      `cd ${REPO}`,
      `git config --replace-all credential.helper ''`,
      `git config --add credential.helper ${sq(helper)}`,
      ...(id ? [`git config user.name ${sq(id.name)}`, `git config user.email ${sq(id.email)}`] : []),
      `git checkout -q --detach "origin/$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || echo main)" 2>/dev/null || true`,
      "need claude && need bun",
    ].join("\n");
    const out = await box.exec(setup);
    if (out.exitCode !== 0) throw new Error(`couldn't set up the Box: ${out.stdout.trim().slice(-400) || "Claude Code or bun couldn't be installed"}`);
  }

  async resume(job: Job, message: string) {
    const state = this.read(job);
    if (!state) throw new Error(`${jobKey(job)} has no Box to resume`);
    const box = await this.box(job, state);
    if (await this.running(box, state)) {
      // Delivered by `events` once the current turn ends.
      this.write(job, { ...state, queued: [...state.queued, message] });
      return;
    }
    const session = state.sessionId ?? job.status.sessionId;
    if (!session) throw new Error(`${jobKey(job)} has no session to resume`);
    await this.refreshToken(box, true);
    await this.launch(job, state, box, message, session);
  }

  private async running(box: BoxHandle, state: BoxState) {
    if (!state.segments) return false;
    return (await box.readText(`${FACTORY}/seg-${state.segments}.exit`, 0, 16)) === null;
  }

  private async launch(job: Job, state: BoxState, box: BoxHandle, prompt: string, resume: string | null) {
    const segment = state.segments + 1;
    const model = modelFor(job.status, job.status.timeline.at(-1)?.stage);
    const secrets = await jobSecrets(this.opts.repoSecrets, job);
    if (resume === null && Object.keys(secrets).length) prompt = `${prompt}\n\n${secretsNote(Object.keys(secrets))}`;
    const token = this.opts.env?.CLAUDE_CODE_OAUTH_TOKEN ?? process.env.CLAUDE_CODE_OAUTH_TOKEN;
    if (!token) throw new Error("No Claude token: add one in the panel's Settings → Connections; Box jobs sign in with it");
    const id = this.opts.gitIdentity;
    const env: Record<string, string> = {
      ...secrets,
      CLAUDE_CODE_OAUTH_TOKEN: token,
      MCP_TOOL_TIMEOUT: "1800000",
      PATH: `${FACTORY}/bin:$PATH`,
      ...(id ? { GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email, GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email } : {}),
    };
    // PATH keeps its own shell expansion; everything else is quoted.
    const envFile = Object.entries(env)
      .filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
      .map(([k, v]) => `export ${k}=${k === "PATH" ? `"${v}"` : sq(v)}`)
      .join("\n");
    const mcpEnv = { FACTORY_MODEL: job.status.model, FACTORY_STAGE_MODELS: JSON.stringify(job.status.stageModels), FACTORY_RUN_MODEL: model };
    const mcp = { mcpServers: { [MCP_SERVER_NAME]: { command: "bun", args: [`${FACTORY}/mcp-server.js`], env: mcpEnv } } };
    await box.write(`${FACTORY}/env`, `${envFile}\n`);
    await box.write(`${FACTORY}/mcp.json`, JSON.stringify(mcp));
    await box.write(`${FACTORY}/prompt-${segment}.txt`, prompt);
    const args = claudeArgs({ model, prompt: PROMPT, resume, mcpConfig: `${FACTORY}/mcp.json`, appendSystemPrompt: PLAYBOOK })
      .map((a) => (a === PROMPT ? `"$(cat ${FACTORY}/prompt-${segment}.txt)"` : a === PLAYBOOK ? `"$(cat ${FACTORY}/playbook.md)"` : sq(a)))
      .join(" ");
    const script = [`set -a; . ${FACTORY}/env; set +a`, `cd ${REPO}`, `claude ${args} > ${FACTORY}/seg-${segment}.jsonl 2> ${FACTORY}/seg-${segment}.err`, `echo $? > ${FACTORY}/seg-${segment}.exit`, ""].join("\n");
    await box.write(`${FACTORY}/run-${segment}.sh`, script);
    // The env file holds the token and the owner's secrets.
    const started = await box.exec(`chmod 600 ${FACTORY}/env ${FACTORY}/prompt-${segment}.txt && cd ${FACTORY} && (setsid nohup sh run-${segment}.sh >/dev/null 2>&1 </dev/null &) && echo started`);
    if (!started.stdout.includes("started")) throw new Error(`couldn't start the agent in the Box: ${started.stdout.trim().slice(-300)}`);
    this.write(job, { ...state, segments: segment, reportedExit: null });
  }

  async events(job: Job): Promise<AgentEvent[]> {
    const state = this.read(job);
    if (!state || !state.segments) return [];
    const box = await this.box(job, state);
    // A run can outlive the token it started with.
    const exitedNow = (await box.readText(`${FACTORY}/seg-${state.segments}.exit`, 0, 16)) !== null;
    if (!exitedNow) await this.refreshToken(box).catch((error) => console.error(JSON.stringify({ event: "github-token:refresh-failed", job: jobKey(job), message: (error as Error).message })));
    const events: AgentEvent[] = [];
    let lastSegmentResult = state.resultSegments.includes(state.segments);
    let drained = true;
    for (let seg = 1; seg <= state.segments; seg++) {
      const from = state.offsets[seg] ?? 0;
      // Exit first, then output: output read after the exit file appears is complete.
      const text = await box.readText(`${FACTORY}/seg-${seg}.jsonl`, from, READ_CHUNK);
      if (!text) continue;
      const end = text.lastIndexOf("\n");
      if (end < 0) {
        if (seg === state.segments) drained = false;
        continue;
      }
      const read = parseLines(job, state, text.slice(0, end));
      events.push(...read.events);
      if (read.sawResult && !state.resultSegments.includes(seg)) state.resultSegments.push(seg);
      if (seg === state.segments) {
        lastSegmentResult ||= read.sawResult;
        drained = Buffer.byteLength(text) < READ_CHUNK && end === text.length - 1;
      }
      state.offsets[seg] = from + Buffer.byteLength(text.slice(0, end + 1));
    }
    // A process that ended without a result line (crash, kill, out of memory) is reported once.
    if (exitedNow && drained && !lastSegmentResult && state.reportedExit !== state.segments) {
      const tail = (await box.exec(`tail -c 400 ${FACTORY}/seg-${state.segments}.err 2>/dev/null`).catch(() => ({ stdout: "" }))).stdout.trim();
      events.push({ kind: "result", ok: false, sessionId: state.sessionId, error: `${CRASHED}${tail ? `: ${tail}` : ""}` });
      state.reportedExit = state.segments;
    }
    if (exitedNow && drained && state.queued.length && (state.sessionId ?? job.status.sessionId)) {
      const message = state.queued.join("\n\n---\n\n");
      await this.refreshToken(box, true);
      await this.launch(job, { ...state, queued: [] }, box, message, state.sessionId ?? job.status.sessionId);
      return events;
    }
    this.write(job, state);
    return events;
  }

  async stop(job: Job) {
    const state = this.read(job);
    if (!state?.segments) return "confirmed" as const;
    const box = await this.opts.api.get(state.boxId).catch(() => undefined);
    if (box === null) return "confirmed" as const;
    if (!box) return "unconfirmed" as const;
    const exited = async () => (await box.readText(`${FACTORY}/seg-${state.segments}.exit`, 0, 16)) !== null;
    if (await exited()) return "confirmed" as const;
    // The Box is the job's alone, so every claude in it is this job's. `[c]` keeps pkill from matching its own shell.
    const signal = (sig: string) => box.exec(`pkill -${sig} -f '[c]laude' || true`).catch(() => undefined);
    await signal("INT");
    // A background process may have started with SIGINT ignored, so TERM follows quickly.
    const grace = this.opts.stopGraceMs ?? 10_000;
    const wait = async () => {
      for (let waited = 0; waited < grace && !(await exited()); waited += 250) await Bun.sleep(250);
    };
    await wait();
    if (!(await exited())) await signal("TERM");
    await wait();
    if (!(await exited())) await signal("KILL");
    await Bun.sleep(500);
    return (await exited()) ? ("confirmed" as const) : ("unconfirmed" as const);
  }

  async state(job: Job): Promise<RunState> {
    const state = this.read(job);
    if (!state) return "gone";
    const box = await this.opts.api.get(state.boxId);
    if (!box) return "gone";
    this.handles.set(box.id, box);
    return (await this.running(box, state)) ? "running" : "idle";
  }

  async cleanup(job: Job) {
    const state = this.read(job);
    if (!state) return;
    const box = await this.opts.api.get(state.boxId).catch(() => undefined);
    if (box === undefined) throw new Error(`couldn't reach Box ${state.boxId} to delete it`);
    await box?.delete();
    this.handles.delete(state.boxId);
    this.tokenAt.delete(state.boxId);
    rmSync(join(this.dir(job), "box.json"), { force: true });
  }

  async readFile(job: Job, path: string) {
    const state = this.read(job);
    if (!state) throw new Error(`${jobKey(job)} has no Box`);
    if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) throw new Error(`${path} isn't an image`);
    const bytes = await (await this.box(job, state)).readBytes(path.startsWith("/") ? path : `${REPO}/${path}`);
    if (bytes.length > MAX_FILE_BYTES) throw new Error(`${path} is over 5 MB`);
    return bytes;
  }
}
