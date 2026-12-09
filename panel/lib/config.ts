import { z } from "zod";
import { settingsSchema } from "@factory/orchestrator/control";
import { store } from "./store";

// The panel's configuration, written by the setup wizard. Only FACTORY_OWNER_LOGINS comes from
// the environment (the Deploy button asks for it), so a fresh deployment can only be set up as
// its owner.

export const appSchema = z.object({
  id: z.number(),
  slug: z.string(),
  owner: z.string(),
  client_id: z.string(),
  client_secret: z.string(),
  webhook_secret: z.string().nullable(),
  pem: z.string(),
  installation_id: z.number().optional(),
});

const joinSchema = z.object({ hash: z.string(), expiresAt: z.number(), placement: z.enum(["machine", "host"]), usedAt: z.number().nullable().default(null) });
/** A joined orchestrator. It keeps a long-lived key (only its hash is stored here) to sync settings. */
const machineSchema = z.object({
  id: z.string(),
  name: z.string(),
  hash: z.string(),
  placement: z.enum(["machine", "host"]),
  joinedAt: z.number(),
  /** Set from Machines › Pause: the machine claims no new jobs until resumed. */
  paused: z.boolean().default(false),
  /** Machines › Take new jobs: whether this machine claims queued work. Jobs pinned to it are claimed either way. */
  claims: z.boolean().default(true),
});

export const configSchema = z.object({
  sessionSecret: z.string(),
  app: appSchema.nullable().default(null),
  /** Set only on factories made before settings moved here; its control issue is read once, then closed. */
  controlRepo: z.string().nullable().default(null),
  ownerIdentity: z.object({ login: z.string(), id: z.number() }).nullable().default(null),
  /** Each owner login's GitHub account id, pinned at its first sign-in so a renamed or re-registered login can't take its place. */
  ownerIds: z.record(z.string(), z.number()).default({}),
  /** The address the GitHub App was registered with; sign-in only works there, so other hosts redirect to it. */
  publicUrl: z.string().nullable().default(null),
  boxApiKey: z.string().nullable().default(null),
  claudeToken: z.string().nullable().default(null),
  orchestratorUrl: z.string().nullable().default(null),
  joins: z.array(joinSchema).default([]),
  machines: z.array(machineSchema).default([]),
  /** Legacy: the one machine that claimed new jobs before each machine had its own switch. Null once switches are set. */
  claimer: z.string().nullable().default(null),
  /** Sealed secret values by repo (owner/name) and variable name; see lib/secrets.ts. Never sent to a browser. */
  repoSecrets: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  /** What Settings and Repositories edit. Null until first read, when it is copied from the old control issue. */
  settings: settingsSchema.nullable().default(null),
});
export type PanelConfig = z.infer<typeof configSchema>;

export function owners(): string[] {
  return (process.env.FACTORY_OWNER_LOGINS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** Why an account may not sign in, or null when it may. */
export function refusal(login: string, id: number | undefined, c: Pick<PanelConfig, "ownerIds" | "ownerIdentity">): "not-owner" | "different-account" | null {
  const key = login.toLowerCase();
  if (!owners().includes(key)) return "not-owner";
  const pinned = c.ownerIds[key] ?? (c.ownerIdentity?.login.toLowerCase() === key ? c.ownerIdentity.id : undefined);
  return pinned === undefined || pinned === id ? null : "different-account";
}

let cached: { value: PanelConfig; at: number } | null = null;
const CACHE_MS = 60_000;

/** The configuration, created with a fresh session key on first read. */
export async function config(opts: { fresh?: boolean } = {}): Promise<PanelConfig> {
  if (!opts.fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  let raw: unknown;
  try {
    raw = await store().read();
  } catch (error) {
    // The store is unreachable or over its limit: keep serving the last config this instance read.
    if (cached && !opts.fresh) return cached.value;
    throw error;
  }
  const parsed = raw ? configSchema.safeParse(raw) : null;
  let value: PanelConfig;
  if (parsed?.success) value = parsed.data;
  else {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    // docker compose sets FACTORY_ORCHESTRATOR_URL, so the App's webhook goes to its orchestrator from the start.
    const orchestratorUrl = process.env.FACTORY_ORCHESTRATOR_URL?.replace(/\/$/, "") || null;
    value = configSchema.parse({ sessionSecret: Buffer.from(bytes).toString("base64"), orchestratorUrl });
    await store().write(value);
  }
  cached = { value, at: Date.now() };
  return value;
}

export async function updateConfig(change: (c: PanelConfig) => PanelConfig | void): Promise<PanelConfig> {
  cached = null;
  const draft = structuredClone(await config({ fresh: true }));
  const next = configSchema.parse(change(draft) ?? draft);
  await store().write(next);
  cached = { value: next, at: Date.now() };
  return next;
}

/** Ready for sign-in: the App exists and is installed. */
export const isSetUp = (c: PanelConfig) => Boolean(c.app?.installation_id);
