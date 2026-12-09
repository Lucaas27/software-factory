import "server-only";
import { Control, settingsSchema, type Settings } from "@factory/orchestrator/control";
import { githubRequest, installationToken, type AppFile } from "@factory/orchestrator/github/app";
import { parseRepo } from "@factory/orchestrator/github/port";
import { RestGitHub } from "@factory/orchestrator/github/rest";
import { config, updateConfig } from "./config";
import { SnapshotGitHub } from "./snapshot";
import type { Session } from "./session";

async function app(): Promise<AppFile> {
  const c = await config();
  if (!c.app?.installation_id) throw new Error("the factory isn't set up yet");
  return c.app;
}

/** Reads (served from the webhook-fed snapshot), and writes that belong to the factory itself. */
export async function appGitHub() {
  const a = await app();
  return new SnapshotGitHub(() => installationToken(a), a.slug);
}

/** Writes that are the owner's own: answers, labels, new issues. GitHub shows them as the owner. */
export async function userGitHub(session: Session) {
  return new RestGitHub(async () => session.token, (await app()).slug);
}

// Short-lived reads shared by every page on this instance. Settings and the App's repositories
// change rarely and only through the panel or GitHub's install page, so a few seconds of
// staleness is invisible while saving a GitHub round trip on every navigation.
const memo = new Map<string, { until: number; value: Promise<unknown> }>();

function remember<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { until: Date.now() + ttlMs, value });
  value.catch(() => memo.delete(key));
  return value;
}

/** Drop cached reads after the panel changes them. */
export function forgetCached() {
  memo.clear();
}

const RETIRED_NOTE =
  "The software factory now keeps its settings in the panel, and heartbeats and the claim lease in the panel's cache, so this issue isn't used anymore. Its settings were copied over.";

/**
 * Settings live in the panel's config store. The first read after the move copies them from the
 * old control issue (read straight from GitHub, not the snapshot) and closes it.
 */
async function loadSettings(): Promise<Settings> {
  // Read from the store, not this instance's cache: a pause saved through another serverless instance
  // must show here at once, or the toggles flip between the old and new values from one refresh to the next.
  const c = await config({ fresh: true });
  if (c.settings) return c.settings;
  const a = await app();
  const moved = c.controlRepo ? await new Control(new RestGitHub(() => installationToken(a), a.slug), parseRepo(c.controlRepo)).retire(RETIRED_NOTE) : null;
  const next = await updateConfig((d) => {
    d.settings ??= moved ?? settingsSchema.parse({});
  });
  return next.settings!;
}

/** Read from the store itself, for an orchestrator: another serverless instance may have just saved a change. */
export async function freshSettings(): Promise<Settings> {
  const c = await config({ fresh: true });
  return c.settings ?? loadSettings();
}

// Not memoised: a memo lives per instance, so two instances showed different pauses within its window.
export const settings = () => loadSettings();

/** Changes the stored settings in place, then drops cached reads. */
export async function updateSettings(change: (s: Settings) => void): Promise<void> {
  await settings();
  await updateConfig((d) => {
    d.settings ??= settingsSchema.parse({});
    change(d.settings);
  });
  forgetCached();
}
export const installedRepos = () => remember("repos", 60_000, async () => (await appGitHub()).repos());

/** The repo's `.env.example` (or `.env.sample`), which names the variables its code reads; null when it has neither. */
export async function envExample(repo: string): Promise<string | null> {
  const a = await app();
  const token = await installationToken(a);
  for (const file of [".env.example", ".env.sample"]) {
    try {
      const res = await githubRequest(token, "GET", `/repos/${repo}/contents/${file}`);
      const content = (res.json as { content?: string; encoding?: string } | null)?.content;
      if (content) return Buffer.from(content, "base64").toString("utf8");
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error;
    }
  }
  return null;
}

export async function appSlug() {
  return (await app()).slug;
}
