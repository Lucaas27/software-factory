import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { EVIDENCE_MARKER, checkSchema, type Evidence } from "./report";

// The `verify` tool: runs the repo's checks at HEAD in the agent's workspace. Its result is the
// only evidence the factory accepts for "merge when confident", so the agent can't just say so.

const CHECK_TIMEOUT_MS = 20 * 60_000;
const TAIL = 3000;

type Check = { name: string; run: string };
const normalize = (c: z.infer<typeof checkSchema>): Check => (typeof c === "string" ? { name: c, run: c } : c);

/** Checks from .factory/setup.json when the repo has one; otherwise the ones the agent passed. */
export function checksFor(cwd: string, fallback: z.infer<typeof checkSchema>[] | undefined): { checks: Check[]; source: string } {
  const recipe = join(cwd, ".factory", "setup.json");
  if (existsSync(recipe)) {
    const parsed = z.object({ checks: z.array(checkSchema).default([]) }).safeParse(JSON.parse(readFileSync(recipe, "utf8")));
    if (parsed.success && parsed.data.checks.length) return { checks: parsed.data.checks.map(normalize), source: ".factory/setup.json" };
  }
  return { checks: (fallback ?? []).map(normalize), source: "the commands you passed" };
}

async function run(cmd: string, cwd: string): Promise<{ exitCode: number; output: string }> {
  const child = Bun.spawn(["sh", "-c", `${cmd} 2>&1`], { cwd, stdout: "pipe", stderr: "ignore", env: process.env });
  const timer = setTimeout(() => child.kill("SIGKILL"), CHECK_TIMEOUT_MS);
  const output = await new Response(child.stdout).text();
  const exitCode = await child.exited;
  clearTimeout(timer);
  return { exitCode: child.signalCode ? 124 : exitCode, output: output.slice(-TAIL * 4) };
}

export async function verify(cwd: string, fallback?: z.infer<typeof checkSchema>[]): Promise<{ text: string; evidence: Evidence | null }> {
  const { checks, source } = checksFor(cwd, fallback);
  if (!checks.length) return { text: "No checks to run: the repo has no .factory/setup.json checks, so pass the lint, typecheck, test and build commands the repo documents as `checks`.", evidence: null };
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const results: { name: string; exitCode: number; output: string }[] = [];
  for (const c of checks) results.push({ name: c.name, ...(await run(c.run, cwd)) });
  const sha = git("rev-parse", "HEAD");
  const clean = git("status", "--porcelain") === "";
  const evidence: Evidence = { sha, passed: clean && results.every((r) => r.exitCode === 0), clean, checks: results.map(({ name, exitCode }) => ({ name, exitCode })) };
  const lines = results.map((r) => `- ${r.exitCode === 0 ? "pass" : `FAIL (exit ${r.exitCode})`}: ${r.name}`);
  const failures = results.filter((r) => r.exitCode !== 0).map((r) => `\n### ${r.name}\n\n${r.output.slice(-TAIL)}`);
  const text = [
    `Ran ${checks.length} check${checks.length === 1 ? "" : "s"} from ${source} at ${sha.slice(0, 12)}:`,
    ...lines,
    clean ? "" : "\nThe working tree has uncommitted changes, so this doesn't count. Commit everything and verify again.",
    evidence.passed ? "\nAll passed. Push this commit; the evidence only counts for the PR's head commit." : "\nFix what failed, commit, and verify again.",
    ...failures,
    `\n${EVIDENCE_MARKER}${JSON.stringify(evidence)}`,
  ].join("\n");
  return { text, evidence };
}
