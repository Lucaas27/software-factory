import { expect, test } from "bun:test";
import { statusSchema } from "@factory/shared";
import { inbox, type JobView } from "../lib/inbox";
import { seal, unseal, type Session } from "../lib/session";

const SECRET = "x".repeat(44);
const session: Session = { login: "Lucaas27", avatar: null, token: "ghu_x", tokenExpiresAt: null, refreshToken: null, expiresAt: Date.now() + 60_000 };

test("a sealed session opens only with the same secret and before it expires", async () => {
  const cookie = await seal(session, SECRET);
  expect(cookie).not.toContain("ghu_x");
  expect(await unseal(cookie, SECRET)).toEqual(session);
  expect(await unseal(cookie, "y".repeat(44))).toBeNull();
  expect(await unseal(`${cookie.slice(0, -2)}AA`, SECRET)).toBeNull();
  expect(await unseal(cookie, SECRET, session.expiresAt + 1)).toBeNull();
  expect(await unseal(undefined, SECRET)).toBeNull();
});

const status = (patch: Record<string, unknown> = {}) =>
  statusSchema.parse({ version: 1, attempt: 1, branch: null, harness: "claude", model: "m", executor: "local", orchestrator: "o", updatedAt: "", ...patch });
const job = (stage: JobView["stage"], labels: string[] = [], s = status()): JobView => ({
  key: `a/b#${stage}`, repo: "a/b", number: 1, title: "t", url: "", state: "open", stage, labels, status: s, updatedAt: "2026-12-07T12:00:00Z", spendUsd: 0,
});

test("the inbox holds questions, handed-over PRs and undismissed failures", () => {
  const confident = status({ assessment: { recommendation: "merge", confident: true, interpretation: "x" } });
  const items = inbox(
    [
      job("waiting", [], status({ question: "CSV?" })),
      job("pr", [], confident),
      job("failed"),
      job("failed", ["factory:dismissed"]),
      job("implementing"),
    ],
    { "a/b": "off" },
  );
  expect(items.map((i) => i.kind).sort()).toEqual(["failure", "question", "review"]);
  const auto = inbox([job("pr", [], confident)], { "a/b": "confident" });
  expect(auto).toEqual([]);
  expect(inbox([job("pr", ["merge:handover"], confident)], { "a/b": "confident" })).toHaveLength(1);
});
