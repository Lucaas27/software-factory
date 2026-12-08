import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { secretNameProblem } from "@factory/shared";
import type { PanelConfig } from "./config";

// Repo secrets: values the owner sets for one repo's jobs (a third-party API key, say). They sit in
// the panel's config store sealed with AES-256-GCM, so a copy of the store file or database row alone
// doesn't show them. The key comes from FACTORY_SECRETS_KEY when set (keep it out of the store),
// else from the store's session key. Values are write-only: pages see names, never values.

const MAX_VALUE = 8192;
const MAX_PER_REPO = 50;

function key(c: Pick<PanelConfig, "sessionSecret">): Buffer {
  const material = process.env.FACTORY_SECRETS_KEY || c.sessionSecret;
  return Buffer.from(hkdfSync("sha256", material, "software-factory", "repo-secrets", 32));
}

export function seal(c: Pick<PanelConfig, "sessionSecret">, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(c), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${[iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".")}`;
}

export function open(c: Pick<PanelConfig, "sessionSecret">, sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("unreadable secret");
  const decipher = createDecipheriv("aes-256-gcm", key(c), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

/** The names of a repo's secrets, for pages. */
export const secretNames = (c: Pick<PanelConfig, "repoSecrets">, repo: string): string[] => Object.keys(c.repoSecrets[repo] ?? {}).sort();

/** Sets a secret in a config draft (use inside updateConfig). Throws on a bad name or value. */
export function putSecret(c: PanelConfig, repo: string, name: string, value: string): void {
  const problem = secretNameProblem(name);
  if (problem) throw new Error(problem);
  if (!value) throw new Error(`${name} needs a value`);
  if (value.length > MAX_VALUE) throw new Error(`${name}'s value is too long`);
  const mine = (c.repoSecrets[repo] ??= {});
  if (!(name in mine) && Object.keys(mine).length >= MAX_PER_REPO) throw new Error(`a repo can have ${MAX_PER_REPO} secrets`);
  mine[name] = seal(c, value);
}

export function dropSecret(c: PanelConfig, repo: string, name: string): void {
  const mine = c.repoSecrets[repo];
  if (!mine) return;
  delete mine[name];
  if (!Object.keys(mine).length) delete c.repoSecrets[repo];
}

/** A repo's secrets in the clear, for the orchestrator that runs its jobs. Skips any that no longer open. */
export function secretsOf(c: PanelConfig, repo: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, sealed] of Object.entries(c.repoSecrets[repo] ?? {})) {
    try {
      out[name] = open(c, sealed);
    } catch {}
  }
  return out;
}
