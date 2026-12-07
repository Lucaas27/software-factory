import { CLAUDE_AGENT_SETTINGS } from "@factory/shared";
import type { LocalExecutor } from "./executors/local";
import { NEW_PROJECT_NOTE, PM_PLAYBOOK, type PmRunner } from "./ideas";

// Runs the product manager with Claude Code on this machine: one `claude -p` per turn, in a
// read-only worktree of the repo (an empty folder for a repo with no commits), allowed to read and search files and nothing else.

const READ_TOOLS = ["Read", "Grep", "Glob", "LS"];
const DENIED_TOOLS = ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"];
const TURN_MS = 10 * 60_000;

export function pmArgs(prompt: string, model: string): string[] {
  return [
    "-p",
    prompt,
    "--output-format",
    "json",
    "--model",
    model,
    "--settings",
    JSON.stringify(CLAUDE_AGENT_SETTINGS),
    "--append-system-prompt",
    PM_PLAYBOOK,
    "--allowedTools",
    READ_TOOLS.join(","),
    "--disallowedTools",
    DENIED_TOOLS.join(","),
  ];
}

export function claudePmRunner(local: LocalExecutor, claudeBin = process.env.FACTORY_CLAUDE_BIN ?? "claude"): PmRunner {
  return async ({ repo, prompt, model }) => {
    const { dir, newProject } = await local.ideaWorkspace(repo);
    const full = newProject ? `${prompt}\n\n${NEW_PROJECT_NOTE}` : prompt;
    const proc = Bun.spawn([claudeBin, ...pmArgs(full, model)], { cwd: dir, env: local.agentEnv(), stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const timer = setTimeout(() => proc.kill("SIGTERM"), TURN_MS);
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).finally(() => clearTimeout(timer));
    if (code !== 0) throw new Error(`claude exited with ${code}: ${stderr.trim().slice(-300)}`);
    const parsed = JSON.parse(stdout) as { result?: string; is_error?: boolean; total_cost_usd?: number };
    if (parsed.is_error || typeof parsed.result !== "string") throw new Error(String(parsed.result ?? "no answer"));
    return { text: parsed.result, costUsd: parsed.total_cost_usd ?? 0 };
  };
}
