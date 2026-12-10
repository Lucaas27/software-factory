import {
  ACTION_LABELS,
  BACKLOG_LABEL,
  IDEA_LABEL,
  SKIP_LABEL,
  FINAL_STAGES,
  LABEL_SPECS,
  CAP_RESET_SUMMARY,
  MACHINE_PREFIX,
  TRIGGER_LABEL,
  isPrioritised,
  isStatusComment,
  nextHistory,
  modelIds,
  overridesOf,
  retryLabels,
  tagProblems,
  parseStatus,
  renderStatus,
  stageOf,
  statusSchema,
  validEfforts,
  withStage,
  type Ask,
  type Executor,
  type Harness,
  type Stage,
  type Status,
} from "@factory/shared";
import type { Comment, GitHubPort, Issue, RepoRef } from "../github/port";
import { blockingIssues, type Blocker } from "./dependencies";
import { isQuestionOnly } from "../questions";

/** Another machine claimed the issue between the candidate list and this claim. The job is theirs; nothing here changed. */
export class ClaimLost extends Error {}

// GitHub Issues as the factory's intake. Labels carry the stage; one hidden status comment per
// issue carries the rest. Everything here is idempotent, so a crash between two writes only
// repeats work on the next tick.

export type Job = { issue: Issue; status: Status; statusCommentId: number };

export type Placement = { harness: Harness; model: string; executor: Executor; stageModels?: Record<string, string>; efforts?: Record<string, string>; budgetUsd?: number | null };

/** Why an issue is up for a claim. */
/** An issue held back by open dependencies. */
export type Blocked = { issue: Issue; waitingFor: string[]; blockers?: Blocker[] };

export type Candidate = { issue: Issue; reason: "new" | "retry" };

export type ResumePlan = { kind: "wait" } | { kind: "resume"; question: string; answer: string; lastReplyId: number; questionOnly: boolean };

export type StopWanted = { stop: false } | { stop: true; why: "closed" | "unlabelled" };

const NOTE = (key: string) => `<!-- software-factory:note:${key} -->`;

export class IssueSource {
  constructor(
    private readonly gh: GitHubPort,
    private readonly owners: readonly string[],
    private readonly orchestrator: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Creates the factory's labels on a repo; existing labels are left alone. */
  async syncLabels(repo: RepoRef) {
    for (const spec of LABEL_SPECS) await this.gh.ensureLabel(repo, spec);
  }

  /**
   * Issues waiting for a claim: newly labelled, re-labelled after a failure or stop, or marked for
   * retry, and whose dependencies are all closed. Those still waiting on one land in `blocked`.
   * Prioritised issues first (the owner asked for them), each group oldest issue first. Queued
   * issues hold no slot until they are claimed.
   */
  async candidates(repos: readonly RepoRef[], blocked: Blocked[] = []): Promise<Candidate[]> {
    const out: Candidate[] = [];
    const cache = new Map<string, Promise<Issue | null>>();
    for (const repo of repos) {
      const seen = new Set<number>();
      for (const issue of [...(await this.gh.issuesWithLabel(repo, TRIGGER_LABEL)), ...(await this.gh.issuesWithLabel(repo, ACTION_LABELS.retry))]) {
        if (seen.has(issue.number)) continue;
        seen.add(issue.number);
        const stage = safeStage(issue.labels);
        if (stage === "invalid") continue;
        let reason: Candidate["reason"] | null = null;
        if (issue.labels.includes(ACTION_LABELS.retry) && (stage === "failed" || stage === "stopped")) reason = "retry";
        else if (issue.labels.includes(TRIGGER_LABEL) && stage === null) reason = "new";
        else if (issue.labels.includes(TRIGGER_LABEL) && (stage === "failed" || stage === "stopped")) reason = "retry";
        if (!reason) continue;
        const blockers = await blockingIssues(this.gh, issue, cache);
        if (blockers.length) blocked.push({ issue, waitingFor: blockers.map((b) => b.text), blockers });
        else out.push({ issue, reason });
      }
    }
    // Oldest issue first. Sorting by last update would let a comment or label change push a
    // queued issue behind later ones, so the queue would not run in the order it was filled.
    const rank = (c: Candidate) => (isPrioritised(c.issue.labels) ? 0 : 1);
    return out.sort((a, b) => rank(a) - rank(b) || a.issue.number - b.issue.number || a.issue.repo.repo.localeCompare(b.issue.repo.repo));
  }

  /**
   * For a repo that queues every open issue: gives the `factory` label to open issues that have
   * none, oldest first, at most `cap` per call. Issues already in the factory, ideas, backlog
   * items, dismissed ones and `factory:skip` are left alone. Returns what it found and queued.
   */
  async intake(repo: RepoRef, cap: number): Promise<{ open: number; inFactory: number; queued: number[]; waiting: number }> {
    const open = await this.gh.openIssues(repo);
    const left = new Set<string>([IDEA_LABEL, BACKLOG_LABEL, SKIP_LABEL, ACTION_LABELS.dismissed]);
    let inFactory = 0;
    const todo: Issue[] = [];
    for (const issue of open) {
      if (issue.labels.includes(TRIGGER_LABEL) || safeStage(issue.labels) !== null) inFactory++;
      else if (!issue.labels.some((l) => left.has(l))) todo.push(issue);
    }
    todo.sort((a, b) => a.number - b.number);
    const queued: number[] = [];
    if (todo.length) await this.syncLabels(repo);
    for (const issue of todo.slice(0, cap)) {
      await this.gh.setLabels(repo, issue.number, [...issue.labels, TRIGGER_LABEL]);
      queued.push(issue.number);
    }
    return { open: open.length, inFactory: inFactory + queued.length, queued, waiting: todo.length - queued.length };
  }

  /**
   * Works out what an issue held back by dependencies needs, without it taking a slot: a
   * dependency that isn't in the factory yet is queued (when it is an issue in a repo the factory
   * watches), and the dependent says on the issue what it is waiting for. The dependent itself is
   * only claimed once every dependency is closed. Returns the dependencies it queued.
   */
  async unblock(entry: Blocked, repos: readonly RepoRef[]): Promise<string[]> {
    const watched = new Set(repos.map((r) => `${r.owner}/${r.repo}`.toLowerCase()));
    const lines: string[] = [];
    // Lines that need the owner; progress lines change every tick and must not post a new note.
    const attention: string[] = [];
    const queued: string[] = [];
    for (const b of entry.blockers ?? []) {
      const dep = b.issue;
      if (!dep) {
        attention.push(`- ${b.text}: the factory can't read it, so it can't tell when it is done.`);
        continue;
      }
      const stage = safeStage(dep.labels);
      if (dep.url.includes("/pull/")) lines.push(`- ${b.text} is a pull request; this starts once it is merged or closed.`);
      else if (dep.labels.includes(TRIGGER_LABEL)) lines.push(`- ${b.text} is in the factory${stage && stage !== "invalid" ? ` (${stage})` : ", queued"}.`);
      else if (stage === "failed" || stage === "stopped") attention.push(`- ${b.text} was ${stage}. Add the \`${ACTION_LABELS.retry}\` label to it, or close it, so this can go on.`);
      else if (stage === null && watched.has(`${dep.repo.owner}/${dep.repo.repo}`.toLowerCase())) {
        await this.syncLabels(dep.repo);
        await this.gh.setLabels(dep.repo, dep.number, [...dep.labels, TRIGGER_LABEL]);
        queued.push(b.text);
        lines.push(`- ${b.text} wasn't in the factory, so it was queued to be built first.`);
      } else if (stage === null) attention.push(`- ${b.text} is in a repo the factory doesn't watch. Close it when it is done, or remove it from this issue.`);
      else lines.push(`- ${b.text} is being worked on (${stage}).`);
    }
    lines.push(...attention);
    const body = `This waits for ${entry.waitingFor.join(", ")} to be closed. It takes no slot meanwhile and starts by itself once they are.\n\n${lines.join("\n")}`;
    const sig = hash(`${entry.waitingFor.join(",")}\n${attention.join("\n")}`);
    const key = `${entry.issue.repo.owner}/${entry.issue.repo.repo}#${entry.issue.number}:${sig}`;
    if (!this.told.has(key)) {
      const mark = NOTE(`blocked:${sig}`);
      const comments = await this.gh.comments(entry.issue.repo, entry.issue.number);
      if (!comments.some((c) => c.isBot && c.body.includes(mark))) await this.gh.createComment(entry.issue.repo, entry.issue.number, `${body}\n\n${mark}`);
      this.told.add(key);
    }
    return queued;
  }

  /** Blocked notes already posted this run, so a waiting issue isn't re-read every tick. */
  private readonly told = new Set<string>();

  /** Where a new job runs: the issue's labels beat the Settings choice. A repository can only change where jobs run, never the harness. */
  static place(labels: readonly string[], repoDefaults: Partial<Placement>, globals: Placement & { models: Record<Harness, string>; codexStageModels?: Record<string, string>; harnessEfforts?: Record<Harness, Record<string, string>> }): Placement {
    const o = overridesOf(labels);
    const harness = o.harness ?? globals.harness;
    // A model label only counts for the harness the job runs on; tagProblems says why one was ignored.
    const model = o.model && modelIds(harness).includes(o.model) ? o.model : undefined;
    return {
      harness,
      executor: o.executor ?? repoDefaults.executor ?? globals.executor,
      model: model ?? (harness === globals.harness ? globals.model : globals.models[harness]),
      // Per-stage models belong to one harness's model family; a `model:` label means one model for the whole job.
      stageModels: model ? {} : { ...((harness === "claude" ? globals.stageModels : globals.codexStageModels) ?? {}) },
      efforts: IssueSource.efforts(harness, o.effort, globals.harnessEfforts?.[harness]),
      budgetUsd: globals.budgetUsd ?? null,
    };
  }

  /** Effort per stage: an `effort:` label for the whole job beats Settings. */
  private static efforts(harness: Harness, label: string | undefined, settings: Record<string, string> | undefined): Record<string, string> {
    const base = validEfforts(harness, settings);
    const one = label && validEfforts(harness, { all: label }).all;
    return one ? Object.fromEntries(Object.keys(base).map((stage) => [stage, one])) : base;
  }

  /** Claims an issue: queued label, fresh attempt in the status comment, owners assigned. */
  async claim(candidate: Candidate, placement: Placement): Promise<Job> {
    const { issue } = candidate;
    const existing = await this.statusComment(issue);
    // Machines claim one job each, so another may have taken this one since the candidate list was read.
    const fresh = await this.gh.issue(issue.repo, issue.number);
    const stillQueued = fresh.labels.includes(TRIGGER_LABEL) || fresh.labels.includes(ACTION_LABELS.retry);
    if (safeStage(fresh.labels) !== safeStage(issue.labels) || !stillQueued) throw new ClaimLost(`#${issue.number} was claimed elsewhere`);
    const attempt = existing?.status ? existing.status.attempt + 1 : 1;
    const at = this.now().toISOString();
    const resetCap = issue.labels.includes(ACTION_LABELS.retryAnyway);
    const status = statusSchema.parse({
      version: 1,
      attempt,
      branch: null,
      ...placement,
      tagNotes: tagProblems(issue.labels, placement.harness),
      orchestrator: this.orchestrator,
      spend: existing?.status?.spend ?? {},
      spendDays: existing?.status?.spendDays ?? {},
      history: existing?.status ? nextHistory(existing.status) : [],
      timeline: [
        ...(existing?.status?.timeline ?? []),
        { stage: "queued", at, summary: [resetCap ? CAP_RESET_SUMMARY : "", candidate.reason === "retry" ? `Attempt ${attempt}` : ""].filter(Boolean).join(" · ") },
      ],
      updatedAt: at,
    });
    // The retry and priority flags are one-shot: a claim uses them up.
    // The pin (sent back to a machine) is used up by the claim, like the flags above.
    const labels = withStage(
      issue.labels.filter((l) => l !== ACTION_LABELS.retry && l !== ACTION_LABELS.retryAnyway && l !== ACTION_LABELS.prioritise && l !== ACTION_LABELS.start && !l.startsWith(MACHINE_PREFIX)),
      "queued",
    );
    if (!labels.includes(TRIGGER_LABEL)) labels.push(TRIGGER_LABEL);
    const id = await this.writeStatus(issue, existing?.id ?? null, status);
    // Comment edits are last-write-wins: read back, and only the machine whose status stuck keeps the issue.
    const won = await this.statusComment(issue);
    if (won?.status?.orchestrator !== this.orchestrator || won.status.attempt !== attempt) throw new ClaimLost(`#${issue.number} was claimed by ${won?.status?.orchestrator ?? "another machine"}`);
    await this.gh.setLabels(issue.repo, issue.number, labels);
    const assigned = issue.assignees.map((a) => a.toLowerCase());
    const missing = this.owners.filter((o) => !assigned.includes(o.toLowerCase()));
    if (missing.length) await this.gh.addAssignees(issue.repo, issue.number, missing).catch(() => {});
    return { issue: { ...issue, labels }, status, statusCommentId: id };
  }

  /** The job for a claimed issue, re-read from GitHub; null when the issue has no readable status. */
  async job(repo: RepoRef, number: number): Promise<Job | null> {
    const issue = await this.gh.issue(repo, number);
    const found = await this.statusComment(issue);
    return found?.status ? { issue, status: found.status, statusCommentId: found.id } : null;
  }

  /**
   * Sends a job back to the queue after it was stopped here for another machine to claim: the
   * retry flag and the pin stay on the issue, so the pinned machine takes it as a fresh attempt.
   */
  async handBack(job: Job, machine: string): Promise<Job> {
    const stopped = await this.moveStage(job, "stopped", `Sent back to ${machine}`);
    const labels = retryLabels(stopped.issue.labels);
    await this.gh.setLabels(job.issue.repo, job.issue.number, labels);
    return { ...stopped, issue: { ...stopped.issue, labels } };
  }

  /** Moves the job's stage label and appends to its timeline. */
  async moveStage(job: Job, stage: Stage, summary = "", patch: Partial<Status> = {}, result = ""): Promise<Job> {
    const at = this.now().toISOString();
    const entry = { stage, at, summary, ...(result ? { result } : {}) };
    const status: Status = { ...job.status, ...patch, timeline: [...job.status.timeline, entry], updatedAt: at };
    let labels = withStage(job.issue.labels, stage);
    if (stage === "failed" || stage === "stopped") labels = labels.filter((l) => l !== TRIGGER_LABEL);
    await this.writeStatus(job.issue, job.statusCommentId, status);
    await this.gh.setLabels(job.issue.repo, job.issue.number, labels);
    return { ...job, issue: { ...job.issue, labels }, status };
  }

  /** Changes the status without a stage move, such as spend or a session id. */
  async patchStatus(job: Job, patch: Partial<Status>): Promise<Job> {
    const status: Status = { ...job.status, ...patch, updatedAt: this.now().toISOString() };
    await this.writeStatus(job.issue, job.statusCommentId, status);
    return { ...job, status };
  }

  /** Posts the agent's question, mentioning the owners, and moves the job to waiting. */
  async ask(job: Job, question: string, summary: string, needsSecrets: string[] = [], ask: Ask | null = null): Promise<Job> {
    const mention = this.owners.map((o) => `@${o}`).join(" ");
    // Values never go on the issue: the panel's inbox takes them and the agent gets them as environment variables.
    const secrets = needsSecrets.length
      ? `\n\nThis job needs ${needsSecrets.map((n) => `\`${n}\``).join(", ")}. Add ${needsSecrets.length > 1 ? "them" : "it"} in the panel (Inbox, or Repositories › Secrets), not here, and the agent continues.`
      : "";
    const posted = await this.gh.createComment(
      job.issue.repo,
      job.issue.number,
      `${mention} the factory needs a decision before it continues.\n\n${question}${secrets}\n\nReply on this issue (or in the panel's inbox) and the agent picks it up.`,
    );
    return this.moveStage(job, "waiting", summary, { question, ask, needsSecrets, lastReplyId: posted.id });
  }

  /** GitHub logins are case-insensitive; the owners list may be typed in any case. */
  private isOwner(login: string): boolean {
    return this.owners.some((o) => o.toLowerCase() === login.toLowerCase());
  }

  /** For a waiting job: the owners' replies since the question, if any. */
  async replies(job: Job): Promise<ResumePlan> {
    if (!job.status.question) return { kind: "wait" };
    const after = job.status.lastReplyId ?? 0;
    const replies = (await this.gh.comments(job.issue.repo, job.issue.number)).filter(
      (c) => c.id > after && !c.isBot && this.isOwner(c.author) && !isStatusComment(c.body),
    );
    if (!replies.length) return { kind: "wait" };
    const questionOnly = replies.every((r) => isQuestionOnly(r.body));
    return { kind: "resume", question: job.status.question, answer: replies.map((r) => r.body.trim()).join("\n\n"), lastReplyId: replies.at(-1)!.id, questionOnly };
  }

  /** Whether the owner asked to stop a job in flight: issue closed, or the factory label removed. */
  static stopWanted(job: Job): StopWanted {
    const stage = safeStage(job.issue.labels);
    if (stage === "invalid" || (stage && FINAL_STAGES.includes(stage))) return { stop: false };
    if (job.issue.state === "closed") return { stop: true, why: "closed" };
    if (!job.issue.labels.includes(TRIGGER_LABEL)) return { stop: true, why: "unlabelled" };
    return { stop: false };
  }

  /** Fails the job with its reason on the issue; re-adding `factory` or `factory:retry` retries it. */
  async fail(job: Job, reason: string): Promise<Job> {
    await this.note(job, `failed:${job.status.attempt}`, `The factory gave up on attempt ${job.status.attempt}: ${reason}\n\nAdd the \`factory\` label again, or press Retry in the panel, to start a new attempt.`);
    return this.moveStage(job, "failed", reason);
  }

  /** Posts a comment once per key; a replay finds the marker and posts nothing. */
  async note(job: Job, key: string, body: string): Promise<void> {
    const comments = await this.gh.comments(job.issue.repo, job.issue.number);
    if (comments.some((c) => c.isBot && c.body.includes(NOTE(key)))) return;
    await this.gh.createComment(job.issue.repo, job.issue.number, `${body}\n\n${NOTE(key)}`);
  }

  private async statusComment(issue: Issue): Promise<{ id: number; status: Status | null } | null> {
    const c: Comment | undefined = (await this.gh.comments(issue.repo, issue.number)).find((x) => x.isBot && isStatusComment(x.body));
    return c ? { id: c.id, status: parseStatus(c.body) } : null;
  }

  private async writeStatus(issue: Issue, id: number | null, status: Status): Promise<number> {
    const body = renderStatus(status);
    if (id) {
      await this.gh.updateComment(issue.repo, id, body);
      return id;
    }
    return (await this.gh.createComment(issue.repo, issue.number, body)).id;
  }
}

function hash(text: string): string {
  let h = 5381;
  for (const ch of text) h = ((h << 5) + h + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}

function safeStage(labels: readonly string[]): Stage | null | "invalid" {
  try {
    return stageOf(labels);
  } catch {
    return "invalid";
  }
}
