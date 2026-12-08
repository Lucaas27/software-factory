import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { EXECUTORS, HARNESSES } from "@factory/shared";

export const CONFIG_DIR = process.env.FACTORY_CONFIG_DIR ?? join(homedir(), ".config", "software-factory");
export const CONFIG_PATH = join(CONFIG_DIR, "config.json");
export const GITHUB_APP_PATH = process.env.FACTORY_GITHUB_APP ?? join(CONFIG_DIR, "github-app.json");

/** The same paths, read from the environment at call time (tests and `join` set it after import). */
export function configPaths() {
  const dir = process.env.FACTORY_CONFIG_DIR ?? join(homedir(), ".config", "software-factory");
  return { dir, config: join(dir, "config.json"), app: process.env.FACTORY_GITHUB_APP ?? join(dir, "github-app.json"), env: join(dir, "orchestrator.env") };
}

export const configSchema = z.object({
  /** GitHub logins allowed to drive the factory (panel sign-in, answers that count). */
  owners: z.array(z.string()).min(1),
  /**
   * owner/name of a repo for the pinned Factory control issue. Only an orchestrator run without a
   * panel needs it; a joined one keeps settings, heartbeats and the lease in the panel.
   */
  controlRepo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
  /** Where this orchestrator runs: your machine (polls) or an always-on host (webhooks). */
  placement: z.enum(["machine", "host"]).default("machine"),
  /** The git identity factory commits are authored with (yours, not an AI's). */
  gitIdentity: z.object({ name: z.string(), email: z.string() }).optional(),
  /** A name for this orchestrator in heartbeats and status comments. */
  name: z.string().optional(),
  pollSeconds: z.number().int().min(15).default(60),
  maxInFlight: z.number().int().positive().default(4),
  /**
   * Codex jobs running at once on this machine. One ChatGPT login is one slot: a second Codex
   * process refreshing the same login can invalidate it, so extra slots are for machines that
   * run Codex under separate logins (separate CODEX_HOME). Applies to Codex jobs in a Box too: they share this machine's login.
   */
  codexSlots: z.number().int().positive().default(1),
  defaults: z
    .object({
      harness: z.enum(HARNESSES).default("claude"),
      executor: z.enum(EXECUTORS).default("local"),
      models: z.object({ claude: z.string().default("claude-sonnet-5-5"), codex: z.string().default("gpt-6.2-sol") }).default({ claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" }),
    })
    .default({ harness: "claude", executor: "local", models: { claude: "claude-sonnet-5-5", codex: "gpt-6.2-sol" } }),
  /** Local checkouts by owner/name, for jobs that run on this machine. */
  checkouts: z.record(z.string(), z.string()).default({}),
  stuckAfterMinutes: z.number().positive().default(30),
  failAfterNudgeMinutes: z.number().positive().default(30),
  cleanupGraceDays: z.number().nonnegative().default(3),
  box: z
    .object({
      maxParallel: z.number().int().positive().default(4),
      hibernateAfterMinutes: z.number().positive().default(5),
      size: z.enum(["small", "medium", "large"]).default("small"),
    })
    .default({ maxParallel: 4, hibernateAfterMinutes: 5, size: "small" }),
  webhook: z.object({ port: z.number().int().default(4610) }).default({ port: 4610 }),
});
export type Config = z.infer<typeof configSchema>;

/** Secrets come from the environment only, never from the config file. */
export const secretsSchema = z.object({
  CLAUDE_CODE_OAUTH_TOKEN: z.string().optional(),
  UPSTASH_BOX_API_KEY: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
});

export function loadConfig(path = CONFIG_PATH): Config {
  if (!existsSync(path)) throw new Error(`no config at ${path}; join this orchestrator with the command from the panel (Settings → Add an orchestrator)`);
  return configSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
