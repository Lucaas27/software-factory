// Self-update. An orchestrator installed from the panel runs bin/orchestrator.js with
// mcp-server.js beside it. When the panel serves a different build, it downloads both, checks
// they hash to that build, swaps them in and exits; launchd or systemd starts the new one.
// Agents run detached, so a job in progress carries on and is picked up again after the restart.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { buildId } from "@factory/shared";

export type Bundle = { dir: string; build: string };

/** The bundle this process runs from, or null when it runs from source (development, Docker). */
export function currentBundle(entry = process.argv[1]): Bundle | null {
  if (!entry || basename(entry) !== "orchestrator.js") return null;
  const dir = dirname(entry);
  const mcp = join(dir, "mcp-server.js");
  if (!existsSync(entry) || !existsSync(mcp)) return null;
  return { dir, build: buildId(readFileSync(entry), readFileSync(mcp)) };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Downloads `want` into the bundle's directory. Returns false, changing nothing, if anything is off. */
export async function installBuild(panel: string, machineKey: string, bundle: Bundle, want: string, fetcher: Fetch = fetch): Promise<boolean> {
  const get = async (file: "orchestrator" | "mcp") => {
    const res = await fetcher(`${panel}/api/join/bundle?file=${file}`, { headers: { authorization: `Bearer ${machineKey}` }, redirect: "manual" });
    if (!res.ok) throw new Error(`downloading the ${file} bundle answered ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const [orchestrator, mcp] = await Promise.all([get("orchestrator"), get("mcp")]);
  if (buildId(orchestrator, mcp) !== want) return false; // the panel moved on mid-download; try next time
  const tmp = (name: string) => join(bundle.dir, `.${name}.${process.pid}.tmp`);
  writeFileSync(tmp("mcp-server.js"), mcp);
  writeFileSync(tmp("orchestrator.js"), orchestrator);
  renameSync(tmp("mcp-server.js"), join(bundle.dir, "mcp-server.js"));
  renameSync(tmp("orchestrator.js"), join(bundle.dir, "orchestrator.js"));
  return true;
}

/** Update when the panel's build differs: right away when asked from the panel, otherwise once idle. */
export function shouldUpdate(s: { bundle: Bundle | null; panelBuild: string | null; requestedAt: number; startedAt: number; busy: boolean }): boolean {
  if (!s.bundle || !s.panelBuild || s.panelBuild === s.bundle.build) return false;
  return !s.busy || s.requestedAt > s.startedAt;
}
