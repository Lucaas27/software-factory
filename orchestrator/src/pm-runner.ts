import { CLAUDE_AGENT_SETTINGS } from "@factory/shared";
import type { LocalExecutor } from "./executors/local";
import { ISOLATION_ARGS, LIMIT_TEXT, effortArgs, resetFromText, runShare } from "./agents/claude";
import { NEW_PROJECT_NOTE, PM_PLAYBOOK, UsageLimitError, type PmRunner } from "./ideas";

// Runs the product manager with Claude Code on this machine: one `claude -p` per turn, in a
// read-only worktree of the repo (an empty folder for a repo with no commits), allowed to read and search files and nothing else.

const READ_TOOLS = ["Read", "Grep", "Glob", "LS"];
const DENIED_TOOLS = ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"];
const TURN_MS = 10 * 60_000;

export function pmArgs(prompt: string, model: string, session: string | null = null, effort?: string): string[] {
  return [
    ...(session ? ["--resume", session] : []),
    "-p",
    prompt,
    "--output-format",
    "json",
    "--model",
    model,
    ...effortArgs(model, effort),
    "--settings",
    JSON.stringify(CLAUDE_AGENT_SETTINGS),
    "--append-system-prompt",
    PM_PLAYBOOK,
    "--allowedTools",
    READ_TOOLS.join(","),
    "--disallowedTools",
    DENIED_TOOLS.join(","),
    // The PM only reads files: no MCP servers and none of the owner's personal setup.
    ...ISOLATION_ARGS,
  ];
}

export function claudePmRunner(local: LocalExecutor, claudeBin = process.env.FACTORY_CLAUDE_BIN ?? "claude"): PmRunner {
  return async ({ repo, prompt, model, effort, session }) => {
    const { dir, newProject } = await local.ideaWorkspace(repo);
    const full = newProject && !session ? `${prompt}\n\n${NEW_PROJECT_NOTE}` : prompt;
    const proc = Bun.spawn([claudeBin, ...pmArgs(full, model, session ?? null, effort)], { cwd: dir, env: local.agentEnv(), stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const timer = setTimeout(() => proc.kill("SIGTERM"), TURN_MS);
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).finally(() => clearTimeout(timer));
    const parsed = (() => {
      try {
        return JSON.parse(stdout) as {
          result?: string;
          is_error?: boolean;
          total_cost_usd?: number;
          api_error_status?: number;
          session_id?: string;
          usage?: Parameters<typeof runShare>[0];
          modelUsage?: Parameters<typeof runShare>[1];
        };
      } catch {
        return null;
      }
    })();
    const said = `${parsed?.result ?? ""} ${stderr}`;
    if ((parsed?.is_error || code !== 0) && (parsed?.api_error_status === 429 || LIMIT_TEXT.test(said))) throw new UsageLimitError(resetFromText(said));
    if (code !== 0) throw new Error(`claude exited with ${code}: ${stderr.trim().slice(-300)}`);
    if (!parsed || parsed.is_error || typeof parsed.result !== "string") throw new Error(String(parsed?.result ?? "no answer"));
    // A continued session reports its whole cost so far; charge this turn only its share.
    return { text: parsed.result, costUsd: (parsed.total_cost_usd ?? 0) * runShare(parsed.usage, parsed.modelUsage), sessionId: parsed.session_id ?? null };
  };
}
