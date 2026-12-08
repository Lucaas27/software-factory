import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { checkSchema } from "./mcp/report";

// A repo's `.factory/setup.json`: the commands that make a fresh workspace ready (install a
// toolchain, fetch dependencies), the directories those tools land in, and the checks `verify`
// runs. Setup runs in the job's workspace before the agent starts, on a machine and in a Box alike,
// so it must be idempotent and leave tracked files alone; a cache under $HOME makes later runs fast.

export const RECIPE_PATH = ".factory/setup.json";
/** How long the setup commands may take together before the job fails. */
export const SETUP_TIMEOUT_MS = 20 * 60_000;
const TAIL = 1500;

export const recipeSchema = z.object({
  setup: z.array(z.string().min(1)).default([]),
  /** Directories put in front of PATH for the agent and its checks, such as "~/.cache/flutter/bin". */
  path: z.array(z.string().min(1)).default([]),
  checks: z.array(checkSchema).default([]),
});
export type Recipe = z.infer<typeof recipeSchema>;

/** Parses a recipe's text; null when there is none, an error when it's there but malformed. */
export function parseRecipe(text: string | null): Recipe | null {
  if (text === null || !text.trim()) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`${RECIPE_PATH} isn't valid JSON: ${(error as Error).message}`);
  }
  const parsed = recipeSchema.safeParse(json);
  if (!parsed.success) throw new Error(`${RECIPE_PATH} doesn't match the recipe format: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
}

export function readRecipe(dir: string): Recipe | null {
  const file = join(dir, RECIPE_PATH);
  return parseRecipe(existsSync(file) ? readFileSync(file, "utf8") : null);
}

/** The recipe's PATH entries with a leading `~` or `$HOME` resolved against `home`. */
export function recipePath(recipe: Recipe | null, home: string): string[] {
  return (recipe?.path ?? []).map((p) => p.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home));
}

/** One shell script that runs the setup commands in order and stops at the first failure. */
export function setupScript(recipe: Recipe, pathPrefix: string[]): string {
  const lines = ["set -e"];
  if (pathPrefix.length) lines.push(`export PATH="${pathPrefix.join(":")}:$PATH"`);
  for (const command of recipe.setup) lines.push(command);
  return `${lines.join("\n")}\n`;
}

export function setupFailure(exitCode: number | string, output: string): Error {
  const tail = output.trim().slice(-TAIL);
  return new Error(`the repo's setup (${RECIPE_PATH}) failed (${exitCode})${tail ? `:\n${tail}` : ""}`);
}
