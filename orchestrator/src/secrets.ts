import { masker } from "@factory/shared";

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
