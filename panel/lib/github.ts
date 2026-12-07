import "server-only";
import { Control } from "@factory/orchestrator/control";
import { installationToken, type AppFile } from "@factory/orchestrator/github/app";
import { parseRepo } from "@factory/orchestrator/github/port";
import { RestGitHub } from "@factory/orchestrator/github/rest";
import { env } from "./env";
import type { Session } from "./session";

const app = (): AppFile => {
  const e = env();
  return {
    id: e.GITHUB_APP_ID,
    slug: e.GITHUB_APP_SLUG,
    client_id: e.GITHUB_APP_CLIENT_ID,
    client_secret: e.GITHUB_APP_CLIENT_SECRET,
    webhook_secret: null,
    pem: e.GITHUB_APP_PRIVATE_KEY,
    installation_id: e.GITHUB_APP_INSTALLATION_ID,
  };
};

/** Reads, and writes that belong to the factory itself (settings in the control issue). */
export const appGitHub = () => new RestGitHub(() => installationToken(app()), env().GITHUB_APP_SLUG);

/** Writes that are the owner's own: answers, labels, new issues. GitHub shows them as the owner. */
export const userGitHub = (session: Session) => new RestGitHub(async () => session.token, env().GITHUB_APP_SLUG);

export const control = () => new Control(appGitHub(), parseRepo(env().FACTORY_CONTROL_REPO));
