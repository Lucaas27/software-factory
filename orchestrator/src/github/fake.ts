import type { Checks, Comment, GitHubPort, Issue, PullRequest, RepoRef, Review, ReviewComment } from "./port";
import { repoKey } from "./port";

/** In-memory GitHub for tests. `now` drives timestamps so tests can order events. */
export class FakeGitHub implements GitHubPort {
  readonly issues = new Map<string, Issue>();
  readonly commentsBy = new Map<string, Comment[]>();
  readonly labelsBy = new Map<string, Set<string>>();
  readonly pinned = new Set<string>();
  readonly pulls = new Map<string, PullRequest>();
  readonly files = new Map<string, string[]>();
  /** CI by commit sha. */
  readonly checksBy = new Map<string, Checks>();
  readonly reviewsBy = new Map<string, Review[]>();
  readonly reviewCommentsBy = new Map<string, ReviewComment[]>();
  readonly merges: { key: string; sha: string; title: string }[] = [];
  readonly branchHeads = new Map<string, string>();
  readonly reverts: { repo: string; sha: string; branch: string; message: string }[] = [];
  readonly uploads = new Map<string, Uint8Array>();
  private nextPull = 100;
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
      .filter((i) => !options.since || i.updatedAt >= options.since)
      .map((i) => this.withBlockers(i));
  }
  async openIssues(repo: RepoRef) {
    return [...this.issues.values()]
      .filter((i) => repoKey(i.repo) === repoKey(repo) && i.state === "open")
      .sort((a, b) => a.number - b.number)
      .map((i) => this.withBlockers(i));
  }
  async recentIssues(repo: RepoRef, since: string) {
    return [...this.issues.values()].filter((i) => repoKey(i.repo) === repoKey(repo) && i.updatedAt >= since).map((i) => ({ ...i, labels: [...i.labels] }));
  }
  private withBlockers(i: Issue): Issue {
    const blockers = this.blockers.get(this.key(i.repo, i.number));
    return { ...i, labels: [...i.labels], ...(blockers ? { openBlockers: blockers.filter((b) => this.get(b, b.number).state === "open").length } : {}) };
  }
  async issue(repo: RepoRef, n: number) {
    return this.withBlockers(this.get(repo, n));
  }
  /** GitHub "Blocked by" links, set by tests: issue key to the issues blocking it. */
  readonly blockers = new Map<string, (RepoRef & { number: number })[]>();
  block(repo: RepoRef, n: number, by: RepoRef & { number: number }) {
    const key = this.key(repo, n);
    this.blockers.set(key, [...(this.blockers.get(key) ?? []), by]);
  }
  async blockedBy(repo: RepoRef, n: number) {
    return (this.blockers.get(this.key(repo, n)) ?? []).map((b) => ({ repo: { owner: b.owner, repo: b.repo }, number: b.number, state: this.get(b, b.number).state }));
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
  async pullFiles(repo: RepoRef, n: number) {
    return this.files.get(this.key(repo, n)) ?? [];
  }
  async checks(_repo: RepoRef, sha: string) {
    return this.checksBy.get(sha) ?? { passed: [], pending: [], failed: [] };
  }
  async reviews(repo: RepoRef, n: number) {
    return this.reviewsBy.get(this.key(repo, n)) ?? [];
  }
  async reviewComments(repo: RepoRef, n: number) {
    return this.reviewCommentsBy.get(this.key(repo, n)) ?? [];
  }
  async mergePull(repo: RepoRef, n: number, options: { sha: string; title: string }) {
    const pr = await this.pullRequest(repo, n);
    if (pr.headSha !== options.sha) throw Object.assign(new Error("Head branch was modified"), { status: 409 });
    if (pr.mergeable === false) throw Object.assign(new Error("Pull Request is not mergeable"), { status: 405 });
    this.pulls.set(this.key(repo, n), { ...pr, state: "closed", merged: true });
    this.merges.push({ key: this.key(repo, n), ...options });
    const merge = `merge-${n}`;
    this.branchHeads.set(`${repoKey(repo)}:${pr.baseBranch}`, merge);
    return merge;
  }
  /** Branches deleted through deleteBranch, so the fake's branch list can drop them. */
  readonly deletedBranches = new Set<string>();
  async branches(repo: RepoRef) {
    const names = new Set<string>();
    for (const [key, pr] of this.pulls) if (key.startsWith(`${repoKey(repo)}#`)) names.add(pr.branch);
    return [...names].filter((b) => !this.deletedBranches.has(`${repoKey(repo)}:${b}`));
  }
  async pullsForBranch(repo: RepoRef, branch: string) {
    return [...this.pulls].filter(([key, pr]) => key.startsWith(`${repoKey(repo)}#`) && pr.branch === branch).map(([, pr]) => ({ state: pr.state, merged: pr.merged }));
  }
  async deleteBranch(repo: RepoRef, branch: string) {
    this.deletedBranches.add(`${repoKey(repo)}:${branch}`);
  }
  async defaultBranch(_repo: RepoRef) {
    return "main";
  }
  async fileExists(repo: RepoRef, path: string) {
    return this.uploads.has(`${repoKey(repo)}:main:${path}`);
  }
  async branchSha(repo: RepoRef, branch: string) {
    return this.branchHeads.get(`${repoKey(repo)}:${branch}`) ?? null;
  }
  async createRevertBranch(repo: RepoRef, options: { sha: string; branch: string; message: string }) {
    this.reverts.push({ repo: repoKey(repo), ...options });
    const sha = `revert-${options.sha}`;
    this.branchHeads.set(`${repoKey(repo)}:${options.branch}`, sha);
    return sha;
  }
  async createPull(repo: RepoRef, draft: { title: string; body: string; head: string; base: string }) {
    const number = this.nextPull++;
    this.pulls.set(this.key(repo, number), {
      number, title: draft.title, body: draft.body, branch: draft.head, baseBranch: draft.base, headSha: this.branchHeads.get(`${repoKey(repo)}:${draft.head}`) ?? "?",
      url: `https://github.com/${repoKey(repo)}/pull/${number}`, state: "open", merged: false, mergeable: true, commitMessages: [],
    });
    return number;
  }
  async putFile(repo: RepoRef, file: { branch: string; path: string; content: Uint8Array; message: string }) {
    this.uploads.set(`${repoKey(repo)}:${file.branch}:${file.path}`, file.content);
    if (!this.branchHeads.has(`${repoKey(repo)}:${file.branch}`)) this.branchHeads.set(`${repoKey(repo)}:${file.branch}`, `put-${file.path}`);
    return `https://github.com/${repoKey(repo)}/blob/${file.branch}/${file.path}?raw=true`;
  }
  async setIssueState(repo: RepoRef, n: number, state: "open" | "closed") {
    this.edit(repo, n, { state });
  }
  /** Test helper: a PR as an agent opens it. */
  openPull(repo: RepoRef, pr: Omit<PullRequest, "url" | "state" | "merged" | "baseBranch" | "mergeable"> & Partial<Pick<PullRequest, "mergeable">>) {
    this.pulls.set(this.key(repo, pr.number), { mergeable: true, ...pr, baseBranch: "main", url: `https://github.com/${repoKey(repo)}/pull/${pr.number}`, state: "open", merged: false });
  }
}
