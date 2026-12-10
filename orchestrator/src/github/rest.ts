import { z } from "zod";
import { githubRequest, installationToken, type AppFile } from "./app";
import type { Checks, Comment, GitHubPort, Issue, PullRequest, RepoRef, Review, ReviewComment } from "./port";

const issueSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string().nullable(),
  html_url: z.string(),
  state: z.enum(["open", "closed"]),
  labels: z.array(z.union([z.string(), z.object({ name: z.string() })])),
  user: z.object({ login: z.string() }).nullable(),
  assignees: z.array(z.object({ login: z.string() })).nullable().default([]),
  updated_at: z.string(),
  pull_request: z.unknown().optional(),
  node_id: z.string(),
  issue_dependencies_summary: z.object({ blocked_by: z.number() }).partial().nullable().optional(),
});
const commentSchema = z.object({
  id: z.number(),
  body: z.string().nullable(),
  created_at: z.string(),
  user: z.object({ login: z.string(), type: z.string() }).nullable(),
});

export const toIssue = (repo: RepoRef, raw: unknown): Issue & { nodeId: string } => {
  const i = issueSchema.parse(raw);
  return {
    repo,
    number: i.number,
    title: i.title,
    body: i.body ?? "",
    url: i.html_url,
    state: i.state,
    labels: i.labels.map((l) => (typeof l === "string" ? l : l.name)),
    author: i.user?.login ?? "ghost",
    assignees: (i.assignees ?? []).map((a) => a.login),
    updatedAt: i.updated_at,
    ...(i.issue_dependencies_summary?.blocked_by !== undefined ? { openBlockers: i.issue_dependencies_summary.blocked_by } : {}),
    nodeId: i.node_id,
  };
};
const pullHeadSchema = z.object({
  head: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }).nullable() }),
  base: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }) }),
});

export const toComment = (raw: unknown): Comment => {
  const c = commentSchema.parse(raw);
  return { id: c.id, author: c.user?.login ?? "ghost", body: c.body ?? "", createdAt: c.created_at, isBot: c.user?.type === "Bot" };
};

const PAGE = 100;
const MAX_PAGES = 20;

/** GitHub over REST, as the factory's App installation or as a signed-in user. */
/**
 * One run per check name: the newest. A re-run leaves the old run on the same commit, and an old run that
 * failed (say, blocked by billing before a fix) must not outweigh the newer pass.
 */
export function newestRuns<T extends { id: number; name: string; started_at: string | null }>(runs: readonly T[]): T[] {
  const byName = new Map<string, T>();
  for (const r of runs) {
    const kept = byName.get(r.name);
    if (!kept || (r.started_at ?? "") > (kept.started_at ?? "") || ((r.started_at ?? "") === (kept.started_at ?? "") && r.id > kept.id)) byName.set(r.name, r);
  }
  return [...byName.values()];
}

export class RestGitHub implements GitHubPort {
  constructor(
    private readonly token: () => Promise<string>,
    private readonly appSlug: string,
  ) {}

  /** Acting as the App installation. */
  static forApp(app: AppFile) {
    return new RestGitHub(() => installationToken(app), app.slug);
  }

  private async call(method: string, path: string, body?: unknown) {
    return githubRequest(await this.token(), method, path, body);
  }

  private async pages(path: string, pick: (json: unknown) => unknown[] = (j) => j as unknown[]): Promise<unknown[]> {
    const all: unknown[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const items = pick((await this.call("GET", `${path}${sep}per_page=${PAGE}&page=${page}`)).json);
      all.push(...items);
      if (items.length < PAGE) break;
    }
    return all;
  }

  async repos() {
    const raw = await this.pages("/installation/repositories", (j) => (j as { repositories: unknown[] }).repositories);
    return raw.map((r) => {
      const { owner, name } = z.object({ owner: z.object({ login: z.string() }), name: z.string() }).parse(r);
      return { owner: owner.login, repo: name };
    });
  }

  async issuesWithLabel(repo: RepoRef, label: string, options: { state?: "open" | "all"; since?: string } = {}) {
    const since = options.since ? `&since=${encodeURIComponent(options.since)}` : "";
    const raw = await this.pages(`/repos/${repo.owner}/${repo.repo}/issues?state=${options.state ?? "open"}&sort=updated&labels=${encodeURIComponent(label)}${since}`);
    return raw.filter((r) => !(r as { pull_request?: unknown }).pull_request).map((r) => toIssue(repo, r));
  }

  async openIssues(repo: RepoRef) {
    const raw = await this.pages(`/repos/${repo.owner}/${repo.repo}/issues?state=open&sort=created&direction=asc`);
    return raw.filter((r) => !(r as { pull_request?: unknown }).pull_request).map((r) => toIssue(repo, r));
  }

  async recentIssues(repo: RepoRef, since: string) {
    const raw = await this.pages(`/repos/${repo.owner}/${repo.repo}/issues?state=all&sort=updated&since=${encodeURIComponent(since)}`);
    return raw.filter((r) => !(r as { pull_request?: unknown }).pull_request).map((r) => toIssue(repo, r));
  }

  async issue(repo: RepoRef, number: number) {
    return toIssue(repo, (await this.call("GET", `/repos/${repo.owner}/${repo.repo}/issues/${number}`)).json);
  }

  async blockedBy(repo: RepoRef, number: number) {
    const raw = await this.pages(`/repos/${repo.owner}/${repo.repo}/issues/${number}/dependencies/blocked_by`);
    return raw.map((r) => {
      const b = z.object({ number: z.number(), state: z.enum(["open", "closed"]), repository_url: z.string().optional() }).parse(r);
      const m = /\/repos\/([^/]+)\/([^/]+)$/.exec(b.repository_url ?? "");
      return { repo: m ? { owner: m[1]!, repo: m[2]! } : repo, number: b.number, state: b.state };
    });
  }

  async setLabels(repo: RepoRef, number: number, labels: string[]) {
    await this.call("PUT", `/repos/${repo.owner}/${repo.repo}/issues/${number}/labels`, { labels });
  }

  async ensureLabel(repo: RepoRef, spec: { name: string; color: string; description: string }) {
    try {
      await this.call("POST", `/repos/${repo.owner}/${repo.repo}/labels`, spec);
    } catch (error) {
      if ((error as { status?: number }).status !== 422) throw error; // 422: it exists already
    }
  }

  async addAssignees(repo: RepoRef, number: number, logins: string[]) {
    await this.call("POST", `/repos/${repo.owner}/${repo.repo}/issues/${number}/assignees`, { assignees: logins });
  }

  async comments(repo: RepoRef, number: number) {
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/issues/${number}/comments`)).map(toComment);
  }

  async createComment(repo: RepoRef, number: number, body: string) {
    return toComment((await this.call("POST", `/repos/${repo.owner}/${repo.repo}/issues/${number}/comments`, { body })).json);
  }

  async updateComment(repo: RepoRef, id: number, body: string) {
    await this.call("PATCH", `/repos/${repo.owner}/${repo.repo}/issues/comments/${id}`, { body });
  }

  async createIssue(repo: RepoRef, draft: { title: string; body: string; labels?: string[] }) {
    return toIssue(repo, (await this.call("POST", `/repos/${repo.owner}/${repo.repo}/issues`, draft)).json);
  }

  async findIssueByTitle(repo: RepoRef, title: string) {
    const raw = await this.pages(`/repos/${repo.owner}/${repo.repo}/issues?state=all&creator=app/${encodeURIComponent(this.appSlug)}`);
    // The newest open one wins, so stray duplicates (closed or older) never split readers and writers.
    const matches = raw.map((r) => toIssue(repo, r)).filter((i) => i.title === title).sort((a, b) => b.number - a.number);
    return matches.find((i) => i.state === "open") ?? matches[0] ?? null;
  }

  async pinIssue(repo: RepoRef, number: number) {
    // Pinning has no REST endpoint; GraphQL's pinIssue takes the issue's node id. Best effort.
    const { nodeId } = toIssue(repo, (await this.call("GET", `/repos/${repo.owner}/${repo.repo}/issues/${number}`)).json);
    await this.call("POST", "/graphql", { query: "mutation($id:ID!){pinIssue(input:{issueId:$id}){issue{number}}}", variables: { id: nodeId } }).catch(() => {});
  }

  async pullRequest(repo: RepoRef, number: number): Promise<PullRequest> {
    const base = `/repos/${repo.owner}/${repo.repo}/pulls/${number}`;
    const pr = z
      .object({
        number: z.number(),
        html_url: z.string(),
        title: z.string(),
        body: z.string().nullable(),
        state: z.enum(["open", "closed"]),
        merged: z.boolean().nullable().default(false),
        mergeable: z.boolean().nullable().default(null),
        head: z.object({ ref: z.string(), sha: z.string() }),
        base: z.object({ ref: z.string() }),
      })
      .parse((await this.call("GET", base)).json);
    const commits = (await this.pages(`${base}/commits`)).map((c) => z.object({ commit: z.object({ message: z.string() }) }).parse(c).commit.message);
    return { number: pr.number, url: pr.html_url, title: pr.title, body: pr.body ?? "", branch: pr.head.ref, headSha: pr.head.sha, state: pr.state, merged: Boolean(pr.merged), commitMessages: commits, baseBranch: pr.base.ref, mergeable: pr.mergeable };
  }

  async pullFiles(repo: RepoRef, number: number) {
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/pulls/${number}/files`)).map((f) => z.object({ filename: z.string() }).parse(f).filename);
  }

  async checks(repo: RepoRef, sha: string): Promise<Checks> {
    const out: Checks = { passed: [], pending: [], failed: [], blocked: [] };
    const runs = newestRuns(
      z
        .object({ check_runs: z.array(z.object({ id: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable(), started_at: z.string().nullable() })) })
        .parse((await this.call("GET", `/repos/${repo.owner}/${repo.repo}/commits/${sha}/check-runs?per_page=100`)).json).check_runs,
    );
    for (const r of runs) {
      if (r.status !== "completed") out.pending.push(r.name);
      else if (["success", "neutral", "skipped"].includes(r.conclusion ?? "")) out.passed.push(r.name);
      else if (await this.billingBlocked(repo, r.id)) out.blocked!.push(r.name);
      else out.failed.push(r.name);
    }
    const statuses = z
      .object({ statuses: z.array(z.object({ context: z.string(), state: z.string() })) })
      .parse((await this.call("GET", `/repos/${repo.owner}/${repo.repo}/commits/${sha}/status`)).json).statuses;
    for (const st of statuses) {
      if (st.state === "success") out.passed.push(st.context);
      else if (st.state === "pending") out.pending.push(st.context);
      else out.failed.push(st.context);
    }
    return out;
  }

  /** GitHub's annotation on a run it refused to start because the account's payments or spending limit block Actions. */
  private async billingBlocked(repo: RepoRef, checkRunId: number): Promise<boolean> {
    const notes = z
      .array(z.object({ message: z.string() }))
      .parse((await this.call("GET", `/repos/${repo.owner}/${repo.repo}/check-runs/${checkRunId}/annotations`)).json);
    return notes.some((n) => /account payments have failed|spending limit needs to be increased/i.test(n.message));
  }

  async reviews(repo: RepoRef, number: number): Promise<Review[]> {
    const schema = z.object({ user: z.object({ login: z.string(), type: z.string() }).nullable(), state: z.string(), commit_id: z.string().nullable() });
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/pulls/${number}/reviews`)).map((raw) => {
      const r = schema.parse(raw);
      return { author: r.user?.login ?? "ghost", isBot: r.user?.type === "Bot", state: r.state, commitId: r.commit_id ?? "" };
    });
  }

  async reviewComments(repo: RepoRef, number: number): Promise<ReviewComment[]> {
    const schema = z.object({ user: z.object({ login: z.string() }).nullable(), commit_id: z.string() });
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/pulls/${number}/comments`)).map((raw) => {
      const c = schema.parse(raw);
      return { author: c.user?.login ?? "ghost", commitId: c.commit_id };
    });
  }

  async mergePull(repo: RepoRef, number: number, options: { sha: string; title: string }) {
    const base = `/repos/${repo.owner}/${repo.repo}`;
    const before = pullHeadSchema.parse((await this.call("GET", `${base}/pulls/${number}`)).json);
    const { json } = await this.call("PUT", `${base}/pulls/${number}/merge`, { merge_method: "squash", sha: options.sha, commit_title: options.title });
    const sha = z.object({ sha: z.string() }).parse(json).sha;
    await this.deleteMergedBranch(repo, before);
    return sha;
  }

  /**
   * Deletes the head branch of a PR that was just merged, so merged work doesn't pile up.
   * Best effort: a failure leaves the branch behind and never fails the merge. Keeps the
   * default branch, branches from forks (their name may belong to the base repo), and any
   * branch that another open PR still uses.
   */
  private async deleteMergedBranch(repo: RepoRef, pr: z.infer<typeof pullHeadSchema>) {
    const branch = pr.head.ref;
    if (branch === pr.base.ref) return;
    if (pr.head.repo?.full_name !== pr.base.repo.full_name) return;
    try {
      const others = await this.pullsForBranch(repo, branch);
      if (others.some((p) => p.state === "open")) return;
      await this.deleteBranch(repo, branch);
    } catch {
      // Left behind on purpose: a missing or already deleted branch is not an error here.
    }
  }

  async defaultBranch(repo: RepoRef) {
    return z.object({ default_branch: z.string() }).parse((await this.call("GET", `/repos/${repo.owner}/${repo.repo}`)).json).default_branch;
  }

  async fileExists(repo: RepoRef, path: string) {
    try {
      await this.call("GET", `/repos/${repo.owner}/${repo.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`);
      return true;
    } catch (error) {
      if ((error as { status?: number }).status === 404) return false;
      throw error;
    }
  }

  async branchSha(repo: RepoRef, branch: string) {
    try {
      const { json } = await this.call("GET", `/repos/${repo.owner}/${repo.repo}/git/ref/heads/${branch}`);
      return z.object({ object: z.object({ sha: z.string() }) }).parse(json).object.sha;
    } catch (error) {
      // 409: the repo has no commits yet.
      if ([404, 409].includes((error as { status?: number }).status ?? 0)) return null;
      throw error;
    }
  }

  async createRevertBranch(repo: RepoRef, options: { sha: string; branch: string; message: string }) {
    const base = `/repos/${repo.owner}/${repo.repo}/git`;
    const commitSchema = z.object({ sha: z.string(), tree: z.object({ sha: z.string() }), parents: z.array(z.object({ sha: z.string() })) });
    const merged = commitSchema.parse((await this.call("GET", `${base}/commits/${options.sha}`)).json);
    const parent = commitSchema.parse((await this.call("GET", `${base}/commits/${merged.parents[0]!.sha}`)).json);
    // A squash merge has one parent, so its parent's tree is the state before it.
    const revert = commitSchema.parse((await this.call("POST", `${base}/commits`, { message: options.message, tree: parent.tree.sha, parents: [merged.sha] })).json);
    await this.call("POST", `${base}/refs`, { ref: `refs/heads/${options.branch}`, sha: revert.sha });
    return revert.sha;
  }

  async createPull(repo: RepoRef, draft: { title: string; body: string; head: string; base: string }) {
    const { json } = await this.call("POST", `/repos/${repo.owner}/${repo.repo}/pulls`, draft);
    return z.object({ number: z.number() }).parse(json).number;
  }

  async putFile(repo: RepoRef, file: { branch: string; path: string; content: Uint8Array; message: string }) {
    if (!(await this.branchSha(repo, file.branch))) {
      const { default_branch } = z.object({ default_branch: z.string() }).parse((await this.call("GET", `/repos/${repo.owner}/${repo.repo}`)).json);
      const sha = await this.branchSha(repo, default_branch);
      // In an empty repo, writing to the default branch creates it.
      if (!sha && file.branch !== default_branch) throw new Error(`${repo.owner}/${repo.repo} has no commits yet, so there is no ${default_branch} to branch from`);
      if (sha) await this.call("POST", `/repos/${repo.owner}/${repo.repo}/git/refs`, { ref: `refs/heads/${file.branch}`, sha });
    }
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    await this.call("PUT", `/repos/${repo.owner}/${repo.repo}/contents/${path}`, { message: file.message, branch: file.branch, content: Buffer.from(file.content).toString("base64") });
    return `https://github.com/${repo.owner}/${repo.repo}/blob/${file.branch}/${path}?raw=true`;
  }

  async branches(repo: RepoRef) {
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/branches`)).map((raw) => z.object({ name: z.string() }).parse(raw).name);
  }

  async pullsForBranch(repo: RepoRef, branch: string) {
    const head = encodeURIComponent(`${repo.owner}:${branch}`);
    return (await this.pages(`/repos/${repo.owner}/${repo.repo}/pulls?state=all&head=${head}`)).map((raw) => {
      const p = z.object({ state: z.enum(["open", "closed"]), merged_at: z.string().nullable() }).parse(raw);
      return { state: p.state, merged: p.merged_at !== null };
    });
  }

  async deleteBranch(repo: RepoRef, branch: string) {
    await this.call("DELETE", `/repos/${repo.owner}/${repo.repo}/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  }

  async setIssueState(repo: RepoRef, number: number, state: "open" | "closed") {
    await this.call("PATCH", `/repos/${repo.owner}/${repo.repo}/issues/${number}`, { state });
  }
}
