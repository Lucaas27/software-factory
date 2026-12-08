import { z } from "zod";
import { BACKLOG_LABEL, IDEA_LABEL } from "@factory/shared";
import type { Comment, GitHubPort, Issue, RepoRef } from "./github/port";
import { repoKey } from "./github/port";

// The product manager. An idea is an issue labelled `factory:idea`; the conversation is its
// comments. When the owner has the last word, the PM (a read-only agent run in a checkout of the
// repo) replies, and may propose a backlog: issues with acceptance criteria. The owner creates
// them from the panel without the `factory` label, then builds the ones they want.

export const PM_MARK = "<!-- software-factory:pm -->";
const PM_COST = /<!-- software-factory:pm-cost ([\d.]+) -->/;
const PM_SESSION = /<!-- software-factory:pm-session ([\w-]+) -->/;
const BACKLOG_BLOCK = /<!-- software-factory:backlog\n([\s\S]*?)\n-->/;
const CREATED_BLOCK = /<!-- software-factory:created\n([\s\S]*?)\n-->/;

export const backlogItemSchema = z.object({
  title: z.string().min(3).max(200),
  /** What and why, for the agent that builds it. */
  body: z.string().max(10_000),
  acceptance: z.array(z.string().min(1).max(500)).min(1).max(15),
  type: z.enum(["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore"]).default("feat"),
});
export type BacklogItem = z.infer<typeof backlogItemSchema>;

export const pmOutputSchema = z.object({
  reply: z.string().min(1).max(20_000),
  backlog: z.array(backlogItemSchema).max(20).nullable().default(null),
});
export type PmOutput = z.infer<typeof pmOutputSchema>;

export type Message = { from: "owner" | "pm"; author: string; body: string; at: string };

/** The conversation so far: the issue body, then each comment, minus factory bookkeeping. */
export function conversation(issue: Issue, comments: readonly Comment[]): Message[] {
  return [
    { from: "owner" as const, author: issue.author, body: issue.body, at: "" },
    ...comments
      .filter((c) => !CREATED_BLOCK.test(c.body))
      .map((c) => ({ from: c.body.includes(PM_MARK) ? ("pm" as const) : ("owner" as const), author: c.author, body: stripMarks(c.body), at: c.createdAt })),
  ];
}

const stripMarks = (body: string) => body.replace(PM_MARK, "").replace(BACKLOG_BLOCK, "").replace(PM_COST, "").replace(PM_SESSION, "").trim();

/** What each PM reply on an idea cost (API-equivalent USD), with when it was posted. */
export function pmSpend(comments: readonly Comment[]): { at: string; usd: number }[] {
  return comments.flatMap((c) => {
    const m = c.body.includes(PM_MARK) ? PM_COST.exec(c.body) : null;
    return m ? [{ at: c.createdAt, usd: Number(m[1]) }] : [];
  });
}

/** Whether the PM owes a reply: the last word is an owner's (bots and strangers don't count). */
export function needsReply(issue: Issue, comments: readonly Comment[], owners: readonly string[]): boolean {
  if (issue.state !== "open" || !issue.labels.includes(IDEA_LABEL)) return false;
  const isOwner = (login: string) => owners.some((o) => o.toLowerCase() === login.toLowerCase());
  const last = [...comments].reverse().find((c) => !CREATED_BLOCK.test(c.body) && (c.body.includes(PM_MARK) || (!c.isBot && isOwner(c.author))));
  if (!last) return isOwner(issue.author);
  return !last.body.includes(PM_MARK);
}

/** The latest backlog the PM proposed, unless it was already created. */
export function proposedBacklog(comments: readonly Comment[]): { commentId: number; items: BacklogItem[] } | null {
  for (const c of [...comments].reverse()) {
    if (CREATED_BLOCK.test(c.body)) return null;
    const m = BACKLOG_BLOCK.exec(c.body);
    if (!m) continue;
    const parsed = z.array(backlogItemSchema).safeParse(JSON.parse(m[1]!));
    return parsed.success ? { commentId: c.id, items: parsed.data } : null;
  }
  return null;
}

/** Issue numbers already created from this idea's backlogs, oldest first. */
export function createdIssues(comments: readonly Comment[]): number[] {
  return comments.flatMap((c) => {
    const m = CREATED_BLOCK.exec(c.body);
    if (!m) return [];
    const parsed = z.array(z.number()).safeParse(JSON.parse(m[1]!));
    return parsed.success ? parsed.data : [];
  });
}

export function renderPmComment(out: PmOutput, costUsd = 0, sessionId: string | null = null): string {
  const parts = [PM_MARK, out.reply.trim()];
  if (out.backlog?.length) {
    parts.push(
      "### Proposed backlog",
      out.backlog.map((b, i) => `${i + 1}. **${b.title}** (${b.type})\n${b.acceptance.map((a) => `   - ${a}`).join("\n")}`).join("\n"),
      "_Create these from the Ideas page in the panel. They won't start building until you press Build._",
      `<!-- software-factory:backlog\n${JSON.stringify(out.backlog)}\n-->`,
    );
  }
  if (costUsd > 0) parts.push(`<!-- software-factory:pm-cost ${costUsd.toFixed(4)} -->`);
  if (sessionId && /^[\w-]+$/.test(sessionId)) parts.push(`<!-- software-factory:pm-session ${sessionId} -->`);
  return parts.join("\n\n");
}

/** The body of a backlog issue: what to build, its acceptance criteria, and where it came from. */
export function backlogIssueBody(item: BacklogItem, idea: number): string {
  return [item.body.trim(), "### Acceptance criteria", item.acceptance.map((a, i) => `${i + 1}. ${a}`).join("\n"), `Part of #${idea}.`].filter(Boolean).join("\n\n");
}

/**
 * Files the proposed backlog as issues labelled `factory:backlog` (not `factory`, so nothing
 * builds until the owner says so) and records them on the idea, so a second press does nothing.
 */
export async function createBacklog(gh: GitHubPort, repo: RepoRef, idea: number): Promise<number[]> {
  const comments = await gh.comments(repo, idea);
  const proposed = proposedBacklog(comments);
  if (!proposed) return [];
  await seedIfEmpty(gh, repo);
  const numbers: number[] = [];
  for (const item of proposed.items) {
    const issue = await gh.createIssue(repo, { title: item.title, body: backlogIssueBody(item, idea), labels: [BACKLOG_LABEL] });
    numbers.push(issue.number);
  }
  await gh.createComment(repo, idea, [`Created the backlog:`, numbers.map((n) => `- [ ] #${n}`).join("\n"), `<!-- software-factory:created\n${JSON.stringify(numbers)}\n-->`].join("\n\n"));
  return numbers;
}

/** Added to the PM's prompt when the repository has no code yet. */
export const NEW_PROJECT_NOTE =
  "The repository has no code yet (at most a README, a licence or .github files). This is a new project: follow the New projects section of your instructions.";

/**
 * A repo with no commits has no branch for the factory to build from, so the backlog's first job
 * would have nowhere to start. Give it a README on the default branch first.
 */
export async function seedIfEmpty(gh: GitHubPort, repo: RepoRef): Promise<boolean> {
  const branch = await gh.defaultBranch(repo);
  if (await gh.branchSha(repo, branch)) return false;
  await gh.putFile(repo, { branch, path: "README.md", content: new TextEncoder().encode(`# ${repo.repo}\n`), message: "chore: start the project" });
  return true;
}

export function pmPrompt(issue: Issue, messages: readonly Message[]): string {
  const transcript = messages
    .map((m, i) => (i === 0 ? `## The idea, by ${m.author}\n\n# ${issue.title}\n\n${m.body.trim() || "(no description)"}` : `## ${m.from === "pm" ? "You (PM)" : m.author}\n\n${m.body}`))
    .join("\n\n");
  return [`You are the product manager for ${repoKey(issue.repo)}, talking with its owner about an idea (issue #${issue.number}). The repository is checked out in your working directory; read it to ground what you say.`, "", transcript].join("\n");
}

export const PM_PLAYBOOK = `# Product manager

You help the owner turn an idea into a small, buildable backlog for the software factory, which
builds one issue at a time: triage, implement, verify against the acceptance criteria, open a PR.

- Read the code before you answer, so your questions and plan fit what exists. You can only read files.
- Ask about what matters: who it's for, the smallest useful version, edge cases, what's out of scope. Ask at most three questions at a time, each with concrete options.
- Propose a backlog only when the scope is clear enough to build, or when the owner asks for one. Each item is one PR's worth of work that can be built and verified on its own, in build order, with a Conventional Commit type.
- Every item has acceptance criteria: numbered, each a test or an observable result. The factory checks every one before merging.
- When the owner asks for changes to a proposed backlog, propose the whole revised backlog again.
- Write plainly and briefly. No headings in short replies.

## New projects

When the prompt says the repository has no code yet, you're planning a project from scratch:

- Before any backlog, agree the foundations: language and framework, where it runs or deploys,
  data storage, and anything the owner already uses or wants to avoid. Suggest a sensible default
  for each so the owner can just say yes.
- The first item is always the scaffold (type "build"): the agreed stack set up and running, a
  README saying how to run it, lint and type checks, a test runner with one passing test, and CI
  on GitHub Actions that runs them on every pull request. Its acceptance criteria name the exact
  commands that must pass.
- Then the smallest end-to-end slice of the idea, then the rest, each building on the last.
  Say in each item's body which earlier items it needs.

End your answer with one JSON block, and nothing after it:

\`\`\`json
{ "reply": "what you say to the owner, in Markdown", "backlog": null }
\`\`\`

where "backlog" is null or a list of { "title", "body", "acceptance": ["..."], "type": "feat" }.`;

/** The PM's answer from its final message: the last JSON block, or the whole text as a reply. */
export function parsePmOutput(text: string): PmOutput {
  const blocks = [...text.matchAll(/```json\s*\n([\s\S]*?)\n```/g)];
  const last = blocks.at(-1)?.[1];
  if (last) {
    try {
      const parsed = pmOutputSchema.safeParse(JSON.parse(last));
      if (parsed.success) return parsed.data;
    } catch {}
  }
  const plain = text.replace(/```json[\s\S]*?```/g, "").trim();
  return { reply: plain || "I couldn't put together an answer. Could you say that again?", backlog: null };
}

/** A PM turn stopped by the Claude plan's usage limit: nothing is posted, and the idea waits for the reset. */
export class UsageLimitError extends Error {
  constructor(readonly resetsAt: string | null) {
    super(`Claude usage limit reached${resetsAt ? ` until ${resetsAt}` : ""}`);
  }
}

/**
 * Runs the PM agent once: read-only, in a checkout of the repo; resolves with its final text, what it
 * cost and its session. With `session`, it continues that conversation and `prompt` holds only what's new.
 */
export type PmRunner = (opts: { repo: RepoRef; prompt: string; model: string; effort?: string; session?: string | null }) => Promise<string | { text: string; costUsd: number; sessionId?: string | null }>;

/** The PM's last session on this idea and what the owner said since, so a turn can continue it. */
export function pmContinuation(issue: Issue, comments: readonly Comment[]): { session: string; prompt: string } | null {
  const lastPm = [...comments].reverse().find((c) => c.body.includes(PM_MARK));
  const session = lastPm && PM_SESSION.exec(lastPm.body)?.[1];
  if (!lastPm || !session) return null;
  const since = conversation(issue, comments.slice(comments.indexOf(lastPm) + 1)).slice(1).filter((m) => m.from === "owner");
  if (!since.length) return null;
  return { session, prompt: since.map((m) => `## ${m.author}\n\n${m.body}`).join("\n\n") };
}

/** Ideas waiting on the PM across the given repos. */
export async function ideasNeedingReply(gh: GitHubPort, repos: readonly RepoRef[], owners: readonly string[]) {
  const out: { issue: Issue; comments: Comment[] }[] = [];
  for (const repo of repos) {
    for (const issue of await gh.issuesWithLabel(repo, IDEA_LABEL)) {
      const comments = await gh.comments(repo, issue.number);
      if (needsReply(issue, comments, owners)) out.push({ issue, comments });
    }
  }
  return out;
}

/** One PM turn on an idea: run the agent on the conversation and post its reply. */
export async function replyToIdea(gh: GitHubPort, run: PmRunner, idea: { issue: Issue; comments: Comment[] }, model: string, effort?: string): Promise<PmOutput> {
  const prompt = pmPrompt(idea.issue, conversation(idea.issue, idea.comments));
  // Continuing the last session keeps what the PM already read; it's much cheaper than reading the
  // repo again. A session that's gone (another machine, cleared files) falls back to a fresh start.
  const resume = pmContinuation(idea.issue, idea.comments);
  let out: PmOutput;
  let costUsd = 0;
  let sessionId: string | null = null;
  const once = async (opts: { prompt: string; session?: string | null }) => {
    const result = await run({ repo: idea.issue.repo, model, effort, ...opts });
    if (typeof result !== "string") {
      costUsd += result.costUsd;
      sessionId = result.sessionId ?? null;
    }
    return typeof result === "string" ? result : result.text;
  };
  try {
    let text: string;
    try {
      text = resume ? await once(resume) : await once({ prompt });
    } catch (error) {
      if (!resume || error instanceof UsageLimitError) throw error;
      text = await once({ prompt });
    }
    out = parsePmOutput(text);
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
    out = { reply: `I couldn't think this through just now (${(error as Error).message.slice(0, 200)}). Reply again to have me retry.`, backlog: null };
  }
  await gh.createComment(idea.issue.repo, idea.issue.number, renderPmComment(out, costUsd, sessionId));
  return out;
}
