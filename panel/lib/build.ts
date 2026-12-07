import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildId } from "@factory/shared";

// The orchestrator bundle this panel serves (built by `bun run bundle`), as a short hash. Joined
// orchestrators compare it with their own and update themselves when it differs.

let cached: string | null | undefined;
export function bundleBuild(): string | null {
  if (cached !== undefined) return cached;
  const dir = join(process.cwd(), ".factory");
  const files = [join(dir, "orchestrator.js"), join(dir, "mcp-server.js")];
  cached = files.every((f) => existsSync(f)) ? buildId(readFileSync(files[0]!), readFileSync(files[1]!)) : null;
  return cached;
}
