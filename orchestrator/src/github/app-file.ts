import { existsSync, readFileSync } from "node:fs";
import { GITHUB_APP_PATH } from "../config";
import { appFileSchema, type AppFile } from "./app";

/** The App's credentials as setup-github-app stored them; the panel reads them from env instead. */
export function readAppFile(path = GITHUB_APP_PATH): AppFile {
  if (!existsSync(path)) throw new Error(`no GitHub App at ${path}; run bun run setup:github-app`);
  return appFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
