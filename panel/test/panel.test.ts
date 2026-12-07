import { expect, test } from "bun:test";
import { statusSchema } from "@factory/shared";
import { hasAnswer, inbox, needsOwner, type JobView } from "../lib/inbox";
import { seal, unseal, type Session } from "../lib/session";
import { refusal } from "../lib/config";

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
  key: `a/b#${stage}`, repo: "a/b", number: 1, title: "t", url: "", state: "open", stage, labels, status: s, updatedAt: "2026-12-07T12:00:00Z", spendUsd: 0, answered: false,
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

test("an owner's reply after the question marks it answered, so it stops counting as waiting on you", () => {
  const asked = status({ question: "CSV?", lastReplyId: 10 });
  const c = (id: number, author: string, isBot = false, body = "yes") => ({ id, author, isBot, body, createdAt: "" });
  expect(hasAnswer(asked, [c(9, "Lucaas27"), c(11, "someone"), c(12, "factory[bot]", true)], ["lucaas27"])).toBe(false);
  expect(hasAnswer(asked, [c(11, "Lucaas27")], ["lucaas27"])).toBe(true);
  expect(hasAnswer(status(), [c(11, "Lucaas27")], ["lucaas27"])).toBe(false);

  const items = inbox([{ ...job("waiting", [], asked), answered: true }, job("failed")], { "a/b": "off" });
  expect(items.find((i) => i.kind === "question")).toMatchObject({ answered: true });
  expect(needsOwner(items).map((i) => i.kind)).toEqual(["failure"]);
});

test("only owner logins sign in, and each stays pinned to its first GitHub account", () => {
  const prev = process.env.FACTORY_OWNER_LOGINS;
  process.env.FACTORY_OWNER_LOGINS = "Lucaas27";
  try {
    expect(refusal("someone", 1, { ownerIds: {}, ownerIdentity: null })).toBe("not-owner");
    expect(refusal("lucaas27", 7, { ownerIds: {}, ownerIdentity: null })).toBeNull();
    expect(refusal("Lucaas27", 7, { ownerIds: { lucaas27: 7 }, ownerIdentity: null })).toBeNull();
    expect(refusal("lucaas27", 8, { ownerIds: { lucaas27: 7 }, ownerIdentity: null })).toBe("different-account");
    expect(refusal("lucaas27", undefined, { ownerIds: { lucaas27: 7 }, ownerIdentity: null })).toBe("different-account");
    // Factories set up before ids were pinned fall back to the recorded owner identity.
    expect(refusal("lucaas27", 8, { ownerIds: {}, ownerIdentity: { login: "Lucaas27", id: 7 } })).toBe("different-account");
  } finally {
    process.env.FACTORY_OWNER_LOGINS = prev;
  }
});
