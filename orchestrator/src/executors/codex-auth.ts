import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// The owner's ChatGPT login for Codex is the file `auth.json` in CODEX_HOME (written by
// `codex login`). A Box run gets a copy for as long as its agent runs. Codex refreshes the tokens in
// that file and the refresh token is rotated, so the copy that refreshed is the only valid one: it
// is read back and replaces the orchestrator's own file, otherwise the next run here would find a
// stale login. The content is never logged; only its hash is compared.

export interface CodexAuthStore {
  read(): string | null;
  write(content: string): void;
}

/** The login file of a CODEX_HOME (default `~/.codex`). */
export function fileCodexAuth(home?: string): CodexAuthStore {
  const path = () => join(home || process.env.CODEX_HOME || join(homedir(), ".codex"), "auth.json");
  return {
    read() {
      return existsSync(path()) ? readFileSync(path(), "utf8") : null;
    },
    write(content) {
      mkdirSync(dirname(path()), { recursive: true });
      const tmp = `${path()}.${process.pid}.tmp`;
      writeFileSync(tmp, content, { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, path());
    },
  };
}

export const sha = (content: string) => createHash("sha256").update(content).digest("hex");

const lastRefresh = (content: string): number | null => {
  try {
    const at = Date.parse((JSON.parse(content) as { last_refresh?: string }).last_refresh ?? "");
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
};
const usable = (content: string) => {
  try {
    const v = JSON.parse(content) as { tokens?: unknown; OPENAI_API_KEY?: unknown };
    return typeof v === "object" && v !== null && (typeof v.tokens === "object" || typeof v.OPENAI_API_KEY === "string");
  } catch {
    return false;
  }
};

export type AdoptResult = "unchanged" | "adopted" | "conflict" | "stale" | "invalid";

/**
 * Takes the login a Box ended up with back into the store. `known` is the hash of the content both
 * sides had when the run started or when last synced. The store changes only when it still holds
 * `known` (nothing else re-logged in or refreshed meanwhile) and the Box's copy is not older.
 */
export function adoptRefreshedAuth(store: CodexAuthStore, known: string | null, boxContent: string): { result: AdoptResult; hash: string | null } {
  const boxHash = sha(boxContent);
  if (boxHash === known) return { result: "unchanged", hash: known };
  if (!usable(boxContent)) return { result: "invalid", hash: known };
  const local = store.read();
  if (local !== null && sha(local) !== known) return { result: "conflict", hash: known };
  const [a, b] = [lastRefresh(local ?? ""), lastRefresh(boxContent)];
  if (a !== null && b !== null && b < a) return { result: "stale", hash: known };
  store.write(boxContent);
  return { result: "adopted", hash: boxHash };
}
