import { getCache } from "@vercel/functions";
import { repoKey, type Comment, type Issue, type RepoRef } from "@factory/orchestrator/github/port";
import { RestGitHub, toComment, toIssue } from "@factory/orchestrator/github/rest";
import { runtimeKv, supabase, usingSupabase } from "./store";

// A snapshot of the issues and comments the panel shows, kept in Supabase (or, without it, the
// Runtime Cache) and updated from GitHub's webhook payloads, so page views don't spend the App's
// hourly GitHub quota.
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

const runtimeStore = (): SnapshotStore => {
  const cache = getCache({ namespace: "software-factory-snapshot" });
  return { get: (k) => cache.get(k), set: (k, v) => cache.set(k, v, { ttl: TTL_S }) };
};

type Fetch = (method: "GET" | "POST", query: string, body?: unknown, prefer?: string) => Promise<unknown>;
type Memo = { stamp: number; exp: number; value: unknown };

/**
 * Snapshot entries as expiring rows of the key-value table. Each function instance keeps the last
 * value it read and asks Supabase only for the row's update time, a few bytes, then fetches the
 * value again only when it changed. That keeps page views well inside the Free plan's 5 GB egress.
 */
export function supabaseSnapshotStore(call: Fetch = supabase, now: () => number = Date.now, memo = new Map<string, Memo>()): SnapshotStore {
  const rowKey = (k: string) => `snap:${k}`;
  const eq = (k: string) => `?key=eq.${encodeURIComponent(rowKey(k))}`;
  return {
    async get(k) {
      const head = (await call("GET", `${eq(k)}&select=updated_at`)) as { updated_at: string }[] | null;
      const stamp = head?.[0] ? Date.parse(head[0].updated_at) : NaN;
      if (Number.isNaN(stamp)) return null;
      const seen = memo.get(k);
      if (seen && seen.stamp === stamp) return seen.exp > now() ? seen.value : null;
      const rows = (await call("GET", `${eq(k)}&select=value,updated_at`)) as { value: { exp: number; v: unknown }; updated_at: string }[] | null;
      const row = rows?.[0];
      if (!row) return null;
      memo.set(k, { stamp: Date.parse(row.updated_at), exp: row.value.exp, value: row.value.v });
      return row.value.exp > now() ? row.value.v : null;
    },
    async set(k, v) {
      const at = now();
      const exp = at + TTL_S * 1000;
      await call("POST", "?on_conflict=key", { key: rowKey(k), value: { exp, v }, updated_at: new Date(at).toISOString() }, "resolution=merge-duplicates,return=minimal");
      memo.set(k, { stamp: at, exp, value: v });
      // Old entries are never read again; drop them now and then to stay inside the free 500 MB.
      if (Math.random() < 0.02) await runtimeKv.purgeExpired().catch(() => {});
    },
  };
}

const sharedMemo = new Map<string, Memo>();
const defaultStore = (): SnapshotStore => (usingSupabase() ? supabaseSnapshotStore(supabase, Date.now, sharedMemo) : runtimeStore());

const issuesKey = (repo: RepoRef) => `issues:${repoKey(repo).toLowerCase()}`;
const commentsKey = (repo: RepoRef, number: number) => `comments:${repoKey(repo).toLowerCase()}#${number}`;

export class Snapshot {
  constructor(
    private readonly store: SnapshotStore = defaultStore(),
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
