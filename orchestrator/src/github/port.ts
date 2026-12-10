// The slice of GitHub the orchestrator uses, so the logic above it can run against a fake in tests.

export type RepoRef = { owner: string; repo: string };
export const repoKey = (r: RepoRef) => `${r.owner}/${r.repo}`;
export const parseRepo = (fullName: string): RepoRef => {
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) throw new Error(`not an owner/name: ${fullName}`);
  return { owner, repo };
};

export type Issue = {
  repo: RepoRef;
  number: number;
  title: string;
  body: string;
  url: string;
  state: "open" | "closed";
  labels: string[];
  author: string;
  assignees: string[];
  updatedAt: string;
  /** Open issues GitHub lists as blocking this one (issue dependencies); absent when unknown. */
  openBlockers?: number;
};

export type PullRequest = {
  number: number;
  url: string;
  title: string;
  body: string;
  branch: string;
  headSha: string;
  state: "open" | "closed";
  merged: boolean;
  /** Full commit messages, oldest first. */
  commitMessages: string[];
  baseBranch: string;
  /** GitHub's answer on conflicts; null while it is still computing. */
  mergeable: boolean | null;
};

/** CI at one commit: check runs and commit statuses together. */
/**
 * `blocked`: runs GitHub never started because the account's billing blocked Actions. They are not a code
 * failure, so the factory holds the job instead of sending the agent back to fix them.
 */
export type Checks = { passed: string[]; pending: string[]; failed: string[]; blocked?: string[] };

export type Review = { author: string; isBot: boolean; state: string; commitId: string };
export type ReviewComment = { author: string; commitId: string };

export type Comment = { id: number; author: string; body: string; createdAt: string; isBot: boolean };

export interface GitHubPort {
  /** Repos the App is installed on. */
  repos(): Promise<RepoRef[]>;
  /** Issues carrying the label: open ones by default, or open and closed ones updated since a time. */
  issuesWithLabel(repo: RepoRef, label: string, options?: { state?: "open" | "all"; since?: string }): Promise<Issue[]>;
  /** Every open issue (not pull requests), oldest first. */
  openIssues(repo: RepoRef): Promise<Issue[]>;
  /** Open and closed issues updated since a time, newest first. */
  recentIssues(repo: RepoRef, since: string): Promise<Issue[]>;
  issue(repo: RepoRef, number: number): Promise<Issue>;
  /** The issues GitHub lists under "Blocked by" for this issue (issue dependencies). */
  blockedBy(repo: RepoRef, number: number): Promise<{ repo: RepoRef; number: number; state: "open" | "closed" }[]>;
  setLabels(repo: RepoRef, number: number, labels: string[]): Promise<void>;
  ensureLabel(repo: RepoRef, spec: { name: string; color: string; description: string }): Promise<void>;
  addAssignees(repo: RepoRef, number: number, logins: string[]): Promise<void>;
  comments(repo: RepoRef, number: number): Promise<Comment[]>;
  createComment(repo: RepoRef, number: number, body: string): Promise<Comment>;
  updateComment(repo: RepoRef, id: number, body: string): Promise<void>;
  createIssue(repo: RepoRef, draft: { title: string; body: string; labels?: string[] }): Promise<Issue>;
  /** Issues in the repo whose title matches exactly, open or closed. */
  findIssueByTitle(repo: RepoRef, title: string): Promise<Issue | null>;
  pinIssue(repo: RepoRef, number: number): Promise<void>;
  pullRequest(repo: RepoRef, number: number): Promise<PullRequest>;
  /** Paths the PR changes. */
  pullFiles(repo: RepoRef, number: number): Promise<string[]>;
  checks(repo: RepoRef, sha: string): Promise<Checks>;
  reviews(repo: RepoRef, number: number): Promise<Review[]>;
  reviewComments(repo: RepoRef, number: number): Promise<ReviewComment[]>;
  /** Squash-merges the PR if its head is still `sha`; returns the merge commit's sha. */
  mergePull(repo: RepoRef, number: number, options: { sha: string; title: string }): Promise<string>;
  /** The repository's default branch, such as main. */
  defaultBranch(repo: RepoRef): Promise<string>;
  /** Whether a file exists on the default branch. */
  fileExists(repo: RepoRef, path: string): Promise<boolean>;
  /** The commit a branch points at; null when the branch doesn't exist. */
  branchSha(repo: RepoRef, branch: string): Promise<string | null>;
  /** A new branch with one commit on top of `sha` that undoes it; returns the new commit. */
  createRevertBranch(repo: RepoRef, options: { sha: string; branch: string; message: string }): Promise<string>;
  createPull(repo: RepoRef, draft: { title: string; body: string; head: string; base: string }): Promise<number>;
  /** Writes a file on a branch (made from the default branch if missing); returns a URL that renders it on GitHub. */
  putFile(repo: RepoRef, file: { branch: string; path: string; content: Uint8Array; message: string }): Promise<string>;
  setIssueState(repo: RepoRef, number: number, state: "open" | "closed"): Promise<void>;
  /** Names of the branches in the repo. */
  branches(repo: RepoRef): Promise<string[]>;
  /** The PRs whose head is this branch, of any state (open, closed, merged). */
  pullsForBranch(repo: RepoRef, branch: string): Promise<{ state: "open" | "closed"; merged: boolean }[]>;
  deleteBranch(repo: RepoRef, branch: string): Promise<void>;
}

/** The PR number in a github.com pull request URL for this repo; null for anything else. */
export function prNumberFromUrl(repo: RepoRef, url: string): number | null {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url);
  if (!m || m[1]!.toLowerCase() !== repo.owner.toLowerCase() || m[2]!.toLowerCase() !== repo.repo.toLowerCase()) return null;
  return Number(m[3]);
}
