// Per-repo secrets: the names a job may be given as environment variables, and how their values
// are kept out of anything the factory writes. The panel stores the values; the orchestrator
// fetches them for one repo when it starts that repo's agent and keeps them in memory only.

/** An environment variable name: upper-case letters, digits and underscores, starting with a letter. */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

// Variables that steer the machine, the agent harnesses or the factory itself. A repo secret must
// never replace one of these, so a name here is refused when it is saved and again when injected.
const RESERVED_EXACT = new Set(["PATH", "HOME", "USER", "SHELL", "PWD", "TMPDIR", "NODE_OPTIONS", "BUN_OPTIONS", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "UPSTASH_BOX_API_KEY", "MCP_TOOL_TIMEOUT"]);
const RESERVED_PREFIX = ["FACTORY_", "GITHUB_", "GH_", "GIT_", "LD_", "DYLD_", "BASH_", "NPM_CONFIG_", "ANTHROPIC_", "CLAUDE_", "CODEX_"];

/** Why a name can't be a secret, or null when it can. */
export function secretNameProblem(name: string): string | null {
  if (!SECRET_NAME.test(name)) return `"${name}" isn't a valid variable name: use capital letters, digits and underscores, starting with a letter`;
  if (RESERVED_EXACT.has(name) || RESERVED_PREFIX.some((p) => name.startsWith(p))) return `${name} is reserved for the factory and the agent tools`;
  return null;
}

/** Secret names mentioned by a file such as `.env.example`: `NAME=value`, `export NAME=value` or `# NAME=value`. */
export function parseEnvExample(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:#\s*)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && SECRET_NAME.test(m[1]!) && !secretNameProblem(m[1]!)) names.add(m[1]!);
  }
  return [...names];
}

// Shorter values would mangle ordinary text ("true", "1", "dev") when masked.
const MIN_MASKED = 6;

/** The forms a value may take in output: as is, URL-encoded, and as it appears inside a JSON string. */
function forms(value: string): string[] {
  const all = new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]);
  return [...all].filter((v) => v.length >= MIN_MASKED);
}

/** A masker for a set of secret values; longest first, so a value that contains another is masked whole. */
export function masker(values: Iterable<string>) {
  const list = [...new Set([...values].flatMap(forms))].sort((a, b) => b.length - a.length);
  return {
    mask: (text: string) => list.reduce((t, v) => t.split(v).join("[redacted]"), text),
    leaks: (text: string) => list.some((v) => text.includes(v)),
  };
}

/**
 * Whether free text looks like it carries a key or token: a known prefix, or a long unbroken run
 * of letters and digits. A heuristic for the Inbox's text answer, which is posted on the issue
 * and so must not hold a secret. Commit SHAs, paths and URLs don't count.
 */
export function looksLikeSecret(text: string): boolean {
  return text.split(/\s+/).some((raw) => {
    const t = raw.replace(/^[`"'(<\[]+|[`"')>\],.;:]+$/g, "");
    if (/^(sk-|sk_|pk_|rk_|ghp_|gho_|ghs_|github_pat_|xox[abp]-|AKIA|AIza|eyJ)[A-Za-z0-9_-]{8,}/.test(t)) return true;
    if (t.length < 24 || /^https?:/i.test(t) || /[/.\\]/.test(t) || /^[0-9a-f]{40}$/.test(t)) return false;
    return /^[A-Za-z0-9_+=-]+$/.test(t) && /[A-Za-z]/.test(t) && /\d/.test(t);
  });
}
