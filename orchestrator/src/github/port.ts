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
};

export type Comment = { id: number; author: string; body: string; createdAt: string; isBot: boolean };

export interface GitHubPort {
  /** Repos the App is installed on. */
  repos(): Promise<RepoRef[]>;
  /** Issues carrying the label: open ones by default, or open and closed ones updated since a time. */
  issuesWithLabel(repo: RepoRef, label: string, options?: { state?: "open" | "all"; since?: string }): Promise<Issue[]>;
  issue(repo: RepoRef, number: number): Promise<Issue>;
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
}
