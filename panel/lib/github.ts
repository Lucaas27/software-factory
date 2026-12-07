import "server-only";
import { Control } from "@factory/orchestrator/control";
import { installationToken, type AppFile } from "@factory/orchestrator/github/app";
import { parseRepo } from "@factory/orchestrator/github/port";
import { RestGitHub } from "@factory/orchestrator/github/rest";
import { config } from "./config";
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

// One Control per control repo for the life of the server instance, so the control issue is
// looked up once rather than on every page view.
let controlMemo: { key: string; control: Control } | null = null;

export async function control() {
  const c = await config();
  if (!c.controlRepo) throw new Error("no control repository chosen yet; finish setup");
  const key = `${c.app?.installation_id}:${c.controlRepo}`;
  if (controlMemo?.key !== key) controlMemo = { key, control: new Control(await appGitHub(), parseRepo(c.controlRepo)) };
  return controlMemo.control;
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
  controlMemo = null;
}

export const settings = () => remember("settings", 10_000, async () => (await control()).settings());
export const installedRepos = () => remember("repos", 60_000, async () => (await appGitHub()).repos());

export async function appSlug() {
  return (await app()).slug;
}
