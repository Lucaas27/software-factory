import { getCache } from "@vercel/functions";
import { runtimeKv, usingSupabase } from "./store";
import { repoKey, type Comment, type Issue, type RepoRef } from "@factory/orchestrator/github/port";
import { RestGitHub, toComment, toIssue } from "@factory/orchestrator/github/rest";

// A snapshot of the issues and comments the panel shows, kept in Supabase (else the Runtime Cache) and updated
// from GitHub's webhook payloads, so page views don't spend the App's hourly GitHub quota.
// GitHub stays the source of truth: every entry is re-read from GitHub once it is FRESH_MS old,
// so a missed webhook heals by itself. Elsewhere than Vercel, getCache keeps it in memory.

export const FRESH_MS = 15 * 60_000;
const TTL_S = 24 * 3600;

type Entry<T> = { at: number; value: T };
type IssuesValue = { since: string; issues: Issue[] };

export interface SnapshotStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/**
 * With Supabase the snapshot is rows with an expiry, so it survives redeploys and cache evictions
 * and any function, such as a webhook receiver outside Vercel, can keep it up to date. Each
 * instance also remembers what it read for five seconds, which keeps the reads of one page view and
 * a burst of refreshes from re-reading the same rows: data sent out is the free plan's tightest
 * limit. Five seconds, not a minute, so a webhook's change shows on every instance almost at once.
 */
const LOCAL_MS = 5_000;
const supabaseStore = (): SnapshotStore => {
  const seen = new Map<string, { at: number; value: unknown }>();
  return {
    async get(k) {
      const hit = seen.get(k);
      if (hit && Date.now() - hit.at < LOCAL_MS) return hit.value;
      const value = await runtimeKv.get(`snap:${k}`);
      seen.set(k, { at: Date.now(), value });
      return value;
    },
    async set(k, v) {
      seen.set(k, { at: Date.now(), value: v });
      await runtimeKv.set(`snap:${k}`, v, TTL_S);
    },
  };
};

const runtimeStore = (): SnapshotStore => {
  if (usingSupabase()) return supabaseStore();
  const cache = getCache({ namespace: "software-factory-snapshot" });
  return { get: (k) => cache.get(k), set: (k, v) => cache.set(k, v, { ttl: TTL_S }) };
};

const issuesKey = (repo: RepoRef) => `issues:${repoKey(repo).toLowerCase()}`;
const commentsKey = (repo: RepoRef, number: number) => `comments:${repoKey(repo).toLowerCase()}#${number}`;

export class Snapshot {
  constructor(
    private readonly store: SnapshotStore = runtimeStore(),
    private readonly now: () => number = Date.now,
  ) {}

  private async entry<T>(key: string): Promise<Entry<T> | null> {
    const hit = (await this.store.get(key).catch(() => null)) as Entry<T> | null;
    return hit && typeof hit.at === "number" ? hit : null;
  }
  private async fresh<T>(key: string): Promise<T | null> {
    const hit = await this.entry<T>(key);
    return hit && this.now() - hit.at < FRESH_MS ? hit.value : null;
  }
  private put(key: string, value: unknown, at = this.now()) {
    return this.store.set(key, { at, value } satisfies Entry<unknown>).catch(() => {});
  }
  /** Changes an entry in place, keeping its age so the periodic re-read still happens. */
  private async update<T>(key: string, change: (value: T) => T) {
    const hit = await this.entry<T>(key);
    if (hit) await this.put(key, change(hit.value), hit.at);
  }

  async issues(repo: RepoRef, since: string, load: () => Promise<Issue[]>): Promise<Issue[]> {
    const hit = await this.fresh<IssuesValue>(issuesKey(repo));
    if (hit && hit.since <= since) return hit.issues.filter((i) => i.updatedAt >= since).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const issues = await load();
    await this.put(issuesKey(repo), { since, issues } satisfies IssuesValue);
    return issues;
  }

  async issue(repo: RepoRef, number: number): Promise<Issue | null> {
    const hit = await this.fresh<IssuesValue>(issuesKey(repo));
    return hit?.issues.find((i) => i.number === number) ?? null;
  }

  async comments(repo: RepoRef, number: number, load: () => Promise<Comment[]>): Promise<Comment[]> {
    const hit = await this.fresh<Comment[]>(commentsKey(repo, number));
    if (hit) return hit;
    const comments = await load();
    await this.put(commentsKey(repo, number), comments);
    return comments;
  }

  /** An issue as GitHub now has it, from a webhook payload or a write. */
  async upsertIssue(issue: Issue) {
    await this.update<IssuesValue>(issuesKey(issue.repo), (v) => ({ ...v, issues: [issue, ...v.issues.filter((i) => i.number !== issue.number)] }));
  }

  async upsertComment(repo: RepoRef, number: number, comment: Comment) {
    await this.update<Comment[]>(commentsKey(repo, number), (list) =>
      list.some((c) => c.id === comment.id) ? list.map((c) => (c.id === comment.id ? comment : c)) : [...list, comment],
    );
  }

  async editComment(repo: RepoRef, number: number, id: number, body: string) {
    await this.update<Comment[]>(commentsKey(repo, number), (list) => list.map((c) => (c.id === id ? { ...c, body } : c)));
  }

  async removeComment(repo: RepoRef, number: number, id: number) {
    await this.update<Comment[]>(commentsKey(repo, number), (list) => list.filter((c) => c.id !== id));
  }

  /** Applies a verified webhook delivery. Returns the repo it concerned, if any. */
  async apply(event: string, payload: unknown): Promise<RepoRef | null> {
    const p = payload as {
      action?: string;
      repository?: { name: string; owner: { login: string } };
      issue?: { number: number; pull_request?: unknown };
      comment?: { id: number };
    };
    if (!p.repository) return null;
    const repo = { owner: p.repository.owner.login, repo: p.repository.name };
    const isIssue = p.issue && !p.issue.pull_request;
    if (isIssue && (event === "issues" || event === "issue_comment")) {
      if (event === "issues" && p.action === "deleted") {
        await this.update<IssuesValue>(issuesKey(repo), (v) => ({ ...v, issues: v.issues.filter((i) => i.number !== p.issue!.number) }));
      } else {
        await this.upsertIssue(toIssue(repo, p.issue));
      }
      if (event === "issue_comment" && p.comment) {
        if (p.action === "deleted") await this.removeComment(repo, p.issue!.number, p.comment.id);
        else await this.upsertComment(repo, p.issue!.number, toComment(p.comment));
      }
    }
    return repo;
  }
}

/** The App's GitHub client with reads served from the snapshot and writes kept in step with it. */
export class SnapshotGitHub extends RestGitHub {
  // Which issue a comment belongs to, so an edit by id can update the right snapshot entry.
  private static commentIssue = new Map<number, number>();

  constructor(
    token: () => Promise<string>,
    appSlug: string,
    private readonly snapshot = new Snapshot(),
  ) {
    super(token, appSlug);
  }

  override async recentIssues(repo: RepoRef, since: string) {
    return (await this.snapshot.issues(repo, since, () => super.recentIssues(repo, since))) as (Issue & { nodeId: string })[];
  }

  override async issue(repo: RepoRef, number: number) {
    // Snapshot entries come from toIssue, so they carry the node id too.
    return ((await this.snapshot.issue(repo, number)) as (Issue & { nodeId: string }) | null) ?? super.issue(repo, number);
  }

  override async comments(repo: RepoRef, number: number) {
    const list = await this.snapshot.comments(repo, number, () => super.comments(repo, number));
    for (const c of list) SnapshotGitHub.commentIssue.set(c.id, number);
    return list;
  }

  override async createComment(repo: RepoRef, number: number, body: string) {
    const comment = await super.createComment(repo, number, body);
    SnapshotGitHub.commentIssue.set(comment.id, number);
    await this.snapshot.upsertComment(repo, number, comment);
    return comment;
  }

  override async updateComment(repo: RepoRef, id: number, body: string) {
    await super.updateComment(repo, id, body);
    const number = SnapshotGitHub.commentIssue.get(id);
    if (number !== undefined) await this.snapshot.editComment(repo, number, id, body);
  }
}
