import { masker, secretNameProblem } from "@factory/shared";
import type { Job } from "./source/issues";

// The values of repo secrets this process has handed to agents. Anything the orchestrator writes
// on a job's behalf (live view lines, summaries, questions, issue comments) is masked against
// them, and a PR whose text carries one is sent back. Memory only: nothing here touches disk.

const known = new Set<string>();
let current = masker([]);

/** Remember values so they are masked from now on. */
export function rememberSecrets(values: Iterable<string>) {
  const before = known.size;
  for (const v of values) known.add(v);
  if (known.size !== before) current = masker(known);
}

export const maskSecrets = (text: string) => current.mask(text);
export const leaksSecret = (text: string) => current.leaks(text);

/** Test helper. */
export function forgetSecrets() {
  known.clear();
  current = masker([]);
}

/** Told to the agent at the start of a run: which variables hold the owner's secrets, never their values. */
export const secretsNote = (names: string[]) =>
  `The owner set these secrets for this repo. They are in your environment as variables: ${names.map((n) => `\`${n}\``).join(", ")}. Read them from the environment; never print them, write them to a file in the repo, commit them or put them in a PR. If you need one that isn't listed, report \`waiting\` with \`needsSecrets\`.`;

/**
 * A repo's secrets for one job's agent, minus any name that would replace a variable the factory
 * or the agent tools rely on. Fetched at every launch and resume; a failed fetch gives none.
 */
export async function jobSecrets(fetch: ((repo: string) => Promise<Record<string, string>>) | undefined, job: Job): Promise<Record<string, string>> {
  if (!fetch) return {};
  const { owner, repo } = job.issue.repo;
  let all: Record<string, string>;
  try {
    all = await fetch(`${owner}/${repo}`);
  } catch (error) {
    console.error(JSON.stringify({ event: "secrets:fetch-failed", job: `${owner}/${repo}#${job.issue.number}`, message: (error as Error).message }));
    return {};
  }
  const ok = Object.fromEntries(Object.entries(all).filter(([name, value]) => value && !secretNameProblem(name)));
  rememberSecrets(Object.values(ok));
  return ok;
}
