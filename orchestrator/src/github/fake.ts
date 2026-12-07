import type { Comment, GitHubPort, Issue, PullRequest, RepoRef } from "./port";
import { repoKey } from "./port";

/** In-memory GitHub for tests. `now` drives timestamps so tests can order events. */
export class FakeGitHub implements GitHubPort {
  readonly issues = new Map<string, Issue>();
  readonly commentsBy = new Map<string, Comment[]>();
  readonly labelsBy = new Map<string, Set<string>>();
  readonly pinned = new Set<string>();
  readonly pulls = new Map<string, PullRequest>();
  private nextComment = 1;
  clock = Date.parse("2026-12-07T12:00:00Z");

  constructor(
    readonly installed: RepoRef[],
    readonly botLogin = "software-factory[bot]",
  ) {}

  private now() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }
  private key = (repo: RepoRef, n: number) => `${repoKey(repo)}#${n}`;
  private get(repo: RepoRef, n: number) {
    const issue = this.issues.get(this.key(repo, n));
    if (!issue) throw Object.assign(new Error(`no issue ${this.key(repo, n)}`), { status: 404 });
    return issue;
  }

  /** Test helper: an issue as a person files it. */
  file(repo: RepoRef, draft: Partial<Issue> & { title: string }): Issue {
    const number = [...this.issues.values()].filter((i) => repoKey(i.repo) === repoKey(repo)).length + 1;
    const issue: Issue = { repo, number, body: "", url: `https://github.com/${repoKey(repo)}/issues/${number}`, state: "open", labels: [], author: "Lucaas27", assignees: [], updatedAt: this.now(), ...draft };
    this.issues.set(this.key(repo, number), issue);
    return issue;
  }
  /** Test helper: a person closes or relabels an issue. */
  edit(repo: RepoRef, n: number, change: Partial<Pick<Issue, "state" | "labels">>) {
    Object.assign(this.get(repo, n), change, { updatedAt: this.now() });
  }
  /** Test helper: a comment as a person writes it. */
  say(repo: RepoRef, n: number, author: string, body: string): Comment {
    const c: Comment = { id: this.nextComment++, author, body, createdAt: this.now(), isBot: false };
    this.commentsBy.set(this.key(repo, n), [...(this.commentsBy.get(this.key(repo, n)) ?? []), c]);
    return c;
  }

  async repos() {
    return this.installed;
  }
  async issuesWithLabel(repo: RepoRef, label: string, options: { state?: "open" | "all"; since?: string } = {}) {
    return [...this.issues.values()]
      .filter((i) => repoKey(i.repo) === repoKey(repo) && i.labels.includes(label))
      .filter((i) => (options.state === "all" ? true : i.state === "open"))
      .filter((i) => !options.since || i.updatedAt >= options.since).map((i) => ({ ...i, labels: [...i.labels] }));
  }
  async recentIssues(repo: RepoRef, since: string) {
    return [...this.issues.values()].filter((i) => repoKey(i.repo) === repoKey(repo) && i.updatedAt >= since).map((i) => ({ ...i, labels: [...i.labels] }));
  }
  async issue(repo: RepoRef, n: number) {
    const i = this.get(repo, n);
    return { ...i, labels: [...i.labels] };
  }
  async setLabels(repo: RepoRef, n: number, labels: string[]) {
    const i = this.get(repo, n);
    i.labels = [...new Set(labels)];
    i.updatedAt = this.now();
  }
  async ensureLabel(repo: RepoRef, spec: { name: string }) {
    const set = this.labelsBy.get(repoKey(repo)) ?? new Set();
    set.add(spec.name);
    this.labelsBy.set(repoKey(repo), set);
  }
  async addAssignees(repo: RepoRef, n: number, logins: string[]) {
    const i = this.get(repo, n);
    i.assignees = [...new Set([...i.assignees, ...logins])];
  }
  async comments(repo: RepoRef, n: number) {
    this.get(repo, n);
    return (this.commentsBy.get(this.key(repo, n)) ?? []).map((c) => ({ ...c }));
  }
  async createComment(repo: RepoRef, n: number, body: string) {
    this.get(repo, n);
    const c: Comment = { id: this.nextComment++, author: this.botLogin, body, createdAt: this.now(), isBot: true };
    this.commentsBy.set(this.key(repo, n), [...(this.commentsBy.get(this.key(repo, n)) ?? []), c]);
    return { ...c };
  }
  async updateComment(_repo: RepoRef, id: number, body: string) {
    for (const list of this.commentsBy.values()) {
      const c = list.find((x) => x.id === id);
      if (c) {
        c.body = body;
        return;
      }
    }
    throw Object.assign(new Error(`no comment ${id}`), { status: 404 });
  }
  async createIssue(repo: RepoRef, draft: { title: string; body: string; labels?: string[] }) {
    return this.file(repo, { title: draft.title, body: draft.body, labels: draft.labels ?? [], author: this.botLogin });
  }
  async findIssueByTitle(repo: RepoRef, title: string) {
    return [...this.issues.values()].find((i) => repoKey(i.repo) === repoKey(repo) && i.title === title && i.author === this.botLogin) ?? null;
  }
  async pinIssue(repo: RepoRef, n: number) {
    this.pinned.add(this.key(repo, n));
  }
  async pullRequest(repo: RepoRef, n: number) {
    const pr = this.pulls.get(this.key(repo, n));
    if (!pr) throw Object.assign(new Error(`no PR ${this.key(repo, n)}`), { status: 404 });
    return { ...pr };
  }
  /** Test helper: a PR as an agent opens it. */
  openPull(repo: RepoRef, pr: Omit<PullRequest, "url" | "state" | "merged">) {
    this.pulls.set(this.key(repo, pr.number), { ...pr, url: `https://github.com/${repoKey(repo)}/pull/${pr.number}`, state: "open", merged: false });
  }
}
