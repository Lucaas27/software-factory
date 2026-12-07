import { createHash } from "node:crypto";

// The orchestrator bundle's identity: the same bytes give the same id on the panel, which serves
// the bundle, and on a machine, which runs it. A machine whose id differs updates itself.

export function buildId(orchestrator: Uint8Array, mcp: Uint8Array): string {
  return createHash("sha256").update(orchestrator).update("\0").update(mcp).digest("hex").slice(0, 12);
}

/** What a machine running a bundle reports as its version in heartbeats. */
export const buildVersion = (id: string) => `build ${id}`;
