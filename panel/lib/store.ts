import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Where the panel keeps what the setup wizard creates (the GitHub App's credentials, the session
// key, optional Box and Claude tokens). On Vercel: a private Blob store, created by the Deploy
// button. Locally: a mode-600 file. Nothing here ever goes to the browser.

export interface Store {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
}

const PATHNAME = "software-factory/config.json";

class BlobStore implements Store {
  async read() {
    const { get } = await import("@vercel/blob");
    const res = await get(PATHNAME, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return JSON.parse(await new Response(res.stream).text()) as unknown;
  }
  async write(value: unknown) {
    const { put } = await import("@vercel/blob");
    await put(PATHNAME, JSON.stringify(value), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
  }
}

class FileStore implements Store {
  constructor(private readonly path: string) {}
  async read() {
    return existsSync(/*turbopackIgnore: true*/ this.path) ? (JSON.parse(readFileSync(/*turbopackIgnore: true*/ this.path, "utf8")) as unknown) : null;
  }
  async write(value: unknown) {
    mkdirSync(/*turbopackIgnore: true*/ dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.${process.pid}`;
    writeFileSync(/*turbopackIgnore: true*/ temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(/*turbopackIgnore: true*/ temp, this.path);
  }
}

export const usingBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export function store(): Store {
  if (usingBlob()) return new BlobStore();
  return new FileStore(process.env.FACTORY_PANEL_STORE ?? join(homedir(), ".config", "software-factory", "panel.json"));
}
