import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { z } from "zod";
import { appFileSchema } from "./github/app";
import { configPaths } from "./config";
import { parseEnv, writeEnvFile } from "./env-file";

// Joining trades a one-time token from the panel for this orchestrator's configuration. After that
// the orchestrator syncs with its machine key, so changes in the panel's Settings reach it.

export const payloadSchema = z.object({
  placement: z.enum(["machine", "host"]),
  owners: z.array(z.string()).min(1),
  /** Set only on factories set up before settings moved to the panel. */
  controlRepo: z.string().nullable().optional(),
  app: appFileSchema,
  gitIdentity: z.object({ name: z.string(), email: z.string() }).nullable(),
  secrets: z.object({
    CLAUDE_CODE_OAUTH_TOKEN: z.string().nullable(),
    UPSTASH_BOX_API_KEY: z.string().nullable(),
    GITHUB_WEBHOOK_SECRET: z.string().nullable(),
  }),
});
export type Payload = z.infer<typeof payloadSchema>;

/** An error answer from the panel. 401 means this machine's key was revoked in Settings. */
export class PanelError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function call(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, redirect: "manual" });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${url} answered ${res.status} without JSON; is the panel URL right and setup finished?`);
  }
  if (!res.ok) throw new PanelError(res.status, (body as { error?: string }).error ?? `${url} answered ${res.status}`);
  return body;
}

export async function redeem(panel: string, token: string, name: string) {
  const body = await call(`${panel}/api/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, name }) });
  return payloadSchema.extend({ machineKey: z.string() }).parse(body);
}

export async function fetchSync(panel: string, machineKey: string): Promise<Payload> {
  return payloadSchema.parse(await call(`${panel}/api/orchestrator/sync`, { headers: { authorization: `Bearer ${machineKey}` } }));
}

/**
 * The secrets the owner set for one repo, fetched when a job of that repo is about to run. The
 * panel answers only for enabled repos and the orchestrator asks only for jobs it runs, so a
 * machine never holds another repo's secrets, and nothing is written to disk.
 */
export async function fetchRepoSecrets(panel: string, machineKey: string, repo: string): Promise<Record<string, string>> {
  const body = await call(`${panel}/api/orchestrator/secrets?repo=${encodeURIComponent(repo)}`, { headers: { authorization: `Bearer ${machineKey}` } });
  return z.object({ secrets: z.record(z.string(), z.string()) }).parse(body).secrets;
}

/**
 * Long-polls the panel, which receives GitHub's webhooks, and returns the newest wake number
 * with the panel's current bundle build. The panel holds the request for up to 50 s when nothing has happened.
 */
export async function waitForWake(panel: string, machineKey: string, after: number, signal?: AbortSignal) {
  const body = await call(`${panel}/api/orchestrator/wait?after=${after}`, { headers: { authorization: `Bearer ${machineKey}` }, signal: signal ?? AbortSignal.timeout(70_000) });
  // `build` is the orchestrator bundle the panel serves; `update` when someone pressed Update now.
  // `realtime`: where the panel broadcasts each wake as it happens (Supabase), when it has that.
  const realtime = z.object({ url: z.string().url(), key: z.string().min(1), topic: z.string().min(1) }).nullable().default(null).catch(null);
  return z.object({ wake: z.number(), build: z.string().nullable().default(null), update: z.number().default(0), usage: z.number().default(0), realtime }).parse(body);
}

const private600 = (path: string, text: string) => {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
};

/**
 * Writes the payload to this machine's config dir. Keeps local-only settings (checkouts, timings)
 * and secrets the panel doesn't hold, such as a Claude token typed in at join.
 * Returns whether the change needs a restart (the app, owners or git identity changed).
 */
export function applyPayload(p: Payload, extra: Record<string, string | null | undefined> = {}, name?: string): { restart: boolean } {
  const { dir: CONFIG_DIR, config: CONFIG_PATH, app: GITHUB_APP_PATH, env: ENV_PATH } = configPaths();
  mkdirSync(CONFIG_DIR, { recursive: true });
  const oldConfig = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, "utf8")) : {};
  const oldApp = existsSync(GITHUB_APP_PATH) ? readFileSync(GITHUB_APP_PATH, "utf8") : "";
  const config = {
    ...oldConfig,
    owners: p.owners,
    controlRepo: p.controlRepo ?? oldConfig.controlRepo,
    placement: p.placement,
    ...(p.gitIdentity ? { gitIdentity: p.gitIdentity } : {}),
    ...(name ? { name } : {}),
  };
  const app = JSON.stringify(p.app, null, 2);
  const env = existsSync(ENV_PATH) ? parseEnv(readFileSync(ENV_PATH, "utf8")) : {};
  const merged = { ...env, ...extra };
  for (const [k, v] of Object.entries(p.secrets)) if (v) merged[k] = v;
  private600(GITHUB_APP_PATH, app);
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
  writeEnvFile(merged, ENV_PATH);
  for (const [k, v] of Object.entries(merged)) if (v) process.env[k] = v;
  const restart =
    oldApp !== app ||
    JSON.stringify(oldConfig.owners) !== JSON.stringify(config.owners) ||
    JSON.stringify(oldConfig.gitIdentity) !== JSON.stringify(config.gitIdentity);
  return { restart };
}
