import { Box, BoxError } from "@upstash/box";
import type { BoxApi, BoxHandle } from "./box";
import { NO_BOX_KEY } from "./box";

const WORKSPACE = "/workspace/home/";
const rel = (p: string) => (p.startsWith(WORKSPACE) ? p.slice(WORKSPACE.length) : p);

function handle(box: Box): BoxHandle {
  return {
    id: box.id,
    async exec(command) {
      const run = await box.exec.command(command);
      return { exitCode: run.exitCode ?? (run.status === "failed" ? 1 : 0), stdout: run.stdout || run.result };
    },
    async readText(path, offset, length) {
      try {
        return await box.files.read(rel(path), { offset, length });
      } catch {
        return null;
      }
    },
    async readBytes(path) {
      return new Uint8Array(Buffer.from(await box.files.read(rel(path), { encoding: "base64" }), "base64"));
    },
    async write(path, content) {
      await box.files.write({ path: rel(path), content });
    },
    delete: () => box.delete(),
  };
}

/** The real Upstash Box API, with the key read at every call so a key changed in the panel applies at once. */
export function upstashBoxApi(apiKey: () => string | undefined): BoxApi {
  const key = () => {
    const k = apiKey();
    if (!k) throw new Error(NO_BOX_KEY);
    return k;
  };
  return {
    async create({ name, size, labels }) {
      return handle(await Box.create({ apiKey: key(), name, size, labels, runtime: "node" }));
    },
    async list(label) {
      return (await Box.list({ apiKey: key(), label })).filter((b) => b.status !== "deleted").map((b) => ({ id: b.id, name: b.name ?? "" }));
    },
    async remove(id) {
      try {
        await Box.delete({ apiKey: key(), boxIds: id });
      } catch (error) {
        if (!(error instanceof BoxError && error.statusCode === 404)) throw error;
      }
    },
    async get(id) {
      let box: Box;
      try {
        box = await Box.get(id, { apiKey: key() });
      } catch (error) {
        if (error instanceof BoxError && error.statusCode === 404) return null;
        throw error;
      }
      const { status } = await box.getStatus();
      if (status === "deleted") return null;
      if (status === "paused") await box.resume();
      return handle(box);
    },
  };
}
