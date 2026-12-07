import "server-only";
import { createHash } from "node:crypto";

// One-time join tokens: the panel shows the token once, keeps only its hash, and the
// orchestrator trades it for its configuration within 30 minutes.

export const JOIN_TTL_MS = 30 * 60_000;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
