import { repoKey, type GitHubPort, type Issue, type RepoRef } from "../github/port";

// An issue waits for its dependencies: the issues it names on a "Depends on" or "Blocked by" line
// of its body, and those GitHub lists under "Blocked by" (issue dependencies). It is claimed once
// every one of them is closed, which is also what merging a dependency's PR does.

export type IssueRef = { repo: RepoRef; number: number };

const KEYWORD = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?\s*(?:depends\s+on|blocked\s+by)\b/i;
const LIST_ITEM = /^\s*[-*+]\s+|^\s*\d+[.)]\s+/;
// `#12`, `owner/repo#12`, or an issue or pull request URL on github.com.
const REF = /(?:https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+))|(?:\b([\w.-]+)\/([\w.-]+))?#(\d+)\b/g;

/** The issues an issue body says it depends on, in order, without duplicates or itself. */
export function dependencyRefs(issue: Pick<Issue, "repo" | "number" | "body">): IssueRef[] {
  const lines = issue.body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const found: IssueRef[] = [];
  const seen = new Set<string>([`${repoKey(issue.repo).toLowerCase()}#${issue.number}`]);
  const take = (line: string) => {
    for (const m of line.matchAll(REF)) {
      const repo = m[3] ? { owner: m[1]!, repo: m[2]! } : m[4] ? { owner: m[4], repo: m[5]! } : issue.repo;
      const number = Number(m[3] ?? m[6]);
      const key = `${repoKey(repo).toLowerCase()}#${number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ repo, number });
    }
  };
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence || !KEYWORD.test(line)) continue;
    const rest = line.replace(KEYWORD, "");
    take(rest);
    // "Depends on:" followed by a list of issues, one per line.
    if (!new RegExp(REF.source).test(rest)) {
      for (let j = i + 1; j < lines.length && LIST_ITEM.test(lines[j]!); j++) take(lines[j]!);
    }
  }
  return found;
}

const label = (from: RepoRef, ref: IssueRef) => (repoKey(ref.repo).toLowerCase() === repoKey(from).toLowerCase() ? `#${ref.number}` : `${repoKey(ref.repo)}#${ref.number}`);

export type Blocker = { ref: IssueRef; text: string; /** The dependency itself; null when the factory can't read it. */ issue: Issue | null };

/**
 * The dependencies of `issue` that are still open. A dependency the factory can't read counts as
 * open, so a typo or a missing App install holds the job rather than letting it start too early.
 * `cache` saves reading the same issue twice in a tick.
 */
export async function blockingIssues(gh: GitHubPort, issue: Issue, cache: Map<string, Promise<Issue | null>> = new Map()): Promise<Blocker[]> {
  const refs = dependencyRefs(issue);
  // GitHub's own "Blocked by" links. The issue says how many are open, so this is one extra call
  // only for issues that have some.
  if (issue.openBlockers) {
    for (const b of await gh.blockedBy(issue.repo, issue.number).catch(() => [])) {
      if (b.state === "closed") continue;
      if (!refs.some((r) => r.number === b.number && repoKey(r.repo).toLowerCase() === repoKey(b.repo).toLowerCase())) refs.push({ repo: b.repo, number: b.number });
    }
  }
  const open: Blocker[] = [];
  for (const ref of refs) {
    const key = `${repoKey(ref.repo).toLowerCase()}#${ref.number}`;
    let read = cache.get(key);
    if (!read) {
      read = gh.issue(ref.repo, ref.number).catch(() => null);
      cache.set(key, read);
    }
    const dep = await read;
    if (!dep) open.push({ ref, text: `${label(issue.repo, ref)} (can't read it)`, issue: null });
    else if (dep.state === "open") open.push({ ref, text: label(issue.repo, ref), issue: dep });
  }
  return open;
}

/** The open dependencies of `issue`, as `#12` (or `owner/repo#12`). */
export async function openDependencies(gh: GitHubPort, issue: Issue, cache?: Map<string, Promise<Issue | null>>): Promise<string[]> {
  return (await blockingIssues(gh, issue, cache)).map((b) => b.text);
}
