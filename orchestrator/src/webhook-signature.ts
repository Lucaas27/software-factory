import { createHmac, timingSafeEqual } from "node:crypto";

/** GitHub's X-Hub-Signature-256 check, shared by the orchestrator's own server and the panel's relay. */
export function verifySignature(secret: string, raw: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const WAKE_EVENTS = new Set(["issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_suite"]);
