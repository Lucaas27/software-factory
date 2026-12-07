import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./config";

export const ENV_PATH = join(CONFIG_DIR, "orchestrator.env");

/** KEY=value lines; blank lines and # comments are skipped, surrounding quotes dropped. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/** Loads the secrets file into process.env without overriding what the environment already set. */
export function loadEnvFile(path = ENV_PATH) {
  if (!existsSync(path)) return;
  for (const [k, v] of Object.entries(parseEnv(readFileSync(path, "utf8")))) if (process.env[k] === undefined) process.env[k] = v;
}

/** Writes secrets readable only by this user. Empty values are left out. */
export function writeEnvFile(values: Record<string, string | null | undefined>, path = ENV_PATH) {
  const lines = Object.entries(values)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
  writeFileSync(path, `${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}
