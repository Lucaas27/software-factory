// Branch, commit and PR naming for semantic release (Conventional Commits).

export const CHANGE_TYPES = ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "style", "revert"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

const MAX_SLUG = 40;

/** A short kebab-case slug of an issue title. */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= MAX_SLUG) return slug || "issue";
  const cut = slug.slice(0, MAX_SLUG);
  const lastDash = cut.lastIndexOf("-");
  return (lastDash > 10 ? cut.slice(0, lastDash) : cut).replace(/-+$/, "");
}

/** `<type>/<issue>-<slug>`, with `-a<n>` for attempts after the first. */
export function branchName(type: ChangeType, issue: number, title: string, attempt = 1): string {
  if (!Number.isInteger(attempt) || attempt < 1) throw new Error(`attempt must be a positive integer, got ${attempt}`);
  return `${type}/${issue}-${slugify(title)}${attempt > 1 ? `-a${attempt}` : ""}`;
}

const BRANCH_RE = new RegExp(`^(${CHANGE_TYPES.join("|")})/(\\d+)-([a-z0-9]+(?:-[a-z0-9]+)*?)(?:-a(\\d+))?$`);

/** Parses a factory branch; null for any other branch. */
export function parseBranch(branch: string): { type: ChangeType; issue: number; slug: string; attempt: number } | null {
  const m = BRANCH_RE.exec(branch);
  if (!m) return null;
  return { type: m[1] as ChangeType, issue: Number(m[2]), slug: m[3]!, attempt: m[4] ? Number(m[4]) : 1 };
}

const SUBJECT_RE = new RegExp(`^(${CHANGE_TYPES.join("|")})(\\([a-z0-9-./]+\\))?(!)?: \\S.{0,99}$`);

/** Problems with a Conventional Commit subject (commit message first line or PR title); empty when valid. */
export function subjectProblems(subject: string): string[] {
  const problems: string[] = [];
  if (!SUBJECT_RE.test(subject)) problems.push(`"${subject}" is not "<type>(<scope>)?: <description>" with a known type`);
  else if (/\.$/.test(subject)) problems.push(`"${subject}" ends with a period`);
  return problems;
}

// The owner wants no AI attribution on factory commits or PRs. Agents run with attribution turned
// off (Claude Code: AGENT_SETTINGS below), and the factory refuses a PR whose text still carries it.
const ATTRIBUTION_RES = [
  /^co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|copilot)\b/im,
  /generated (with|by) \[?(claude|codex|chatgpt)/i,
  /claude\.ai\/code/i,
  /^claude-session:/im,
];

/** Problems when text (a commit message or PR body) attributes the work to an AI tool. */
export function attributionProblems(text: string): string[] {
  return ATTRIBUTION_RES.filter((re) => re.test(text)).map((re) => `carries AI attribution (${re.source})`);
}

/** Claude Code settings every factory run starts with: no co-author trailer, no PR footer. */
export const CLAUDE_AGENT_SETTINGS = { attribution: { commit: "", pr: "" }, includeCoAuthoredBy: false } as const;

/** Problems with the commits and PR of a factory branch before the factory accepts its `pr` stage. */
export function pullRequestProblems(
  pr: { branch: string; title: string; body: string; commitSubjects: string[]; commitMessages?: string[] },
  issue: number,
): string[] {
  const problems: string[] = [];
  const parsed = parseBranch(pr.branch);
  if (!parsed) problems.push(`branch ${pr.branch} is not <type>/<issue>-<slug>`);
  else if (parsed.issue !== issue) problems.push(`branch ${pr.branch} names issue ${parsed.issue}, not ${issue}`);
  problems.push(...subjectProblems(pr.title).map((p) => `PR title: ${p}`));
  if (!new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #${issue}\\b`, "i").test(pr.body)) problems.push(`PR body does not say "Closes #${issue}"`);
  for (const subject of pr.commitSubjects) {
    if (/^Merge (branch|remote-tracking branch) /.test(subject)) continue;
    problems.push(...subjectProblems(subject).map((p) => `commit: ${p}`));
  }
  problems.push(...attributionProblems(pr.body).map((p) => `PR body ${p}`));
  for (const message of pr.commitMessages ?? []) problems.push(...attributionProblems(message).map((p) => `commit "${message.split("\n")[0]}" ${p}`));
  return problems;
}
