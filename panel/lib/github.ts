import "server-only";
import { Control } from "@factory/orchestrator/control";
import { installationToken, type AppFile } from "@factory/orchestrator/github/app";
import { parseRepo } from "@factory/orchestrator/github/port";
import { RestGitHub } from "@factory/orchestrator/github/rest";
import { config } from "./config";
import type { Session } from "./session";

async function app(): Promise<AppFile> {
  const c = await config();
  if (!c.app?.installation_id) throw new Error("the factory isn't set up yet");
  return c.app;
}

/** Reads, and writes that belong to the factory itself (settings in the control issue). */
export async function appGitHub() {
  const a = await app();
  return new RestGitHub(() => installationToken(a), a.slug);
}

/** Writes that are the owner's own: answers, labels, new issues. GitHub shows them as the owner. */
export async function userGitHub(session: Session) {
  return new RestGitHub(async () => session.token, (await app()).slug);
}

export async function control() {
  const c = await config();
  if (!c.controlRepo) throw new Error("no control repository chosen yet; finish setup");
  return new Control(await appGitHub(), parseRepo(c.controlRepo));
}

export async function appSlug() {
  return (await app()).slug;
}
