import { expect, test } from "bun:test";
import type { Comment, Issue } from "@factory/orchestrator/github/port";
import { toIssue } from "@factory/orchestrator/github/rest";
import { ownerWrite } from "../lib/owner-write";
import { Snapshot, type SnapshotStore } from "../lib/snapshot";

const memory = (): SnapshotStore => {
  const m = new Map<string, unknown>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const repo = { owner: "Lucaas27", repo: "my-app" };
const since = "2026-11-07T00:00:00Z";
const raw = (labels: string[]) => ({
  number: 5, title: "t5", body: "", html_url: "https://github.com/Lucaas27/my-app/issues/5", state: "open",
  labels: labels.map((name) => ({ name })), user: { login: "Lucaas27" }, assignees: [], updated_at: "2026-12-07T10:00:00Z", node_id: "I_5",
});

/** GitHub as the owner's token sees it, recording each write. */
function fakeGitHub(labels: string[]) {
  const writes: string[] = [];
  let current = toIssue(repo, raw(labels));
  return {
    writes,
    async issue(): Promise<Issue> {
      return current;
    },
    async setLabels(_r: unknown, _n: number, next: string[]) {
      writes.push(`labels:${next.join(",")}`);
      current = { ...current, labels: next };
    },
    async createComment(_r: unknown, _n: number, body: string): Promise<Comment> {
      writes.push(`comment:${body}`);
      return { id: 99, author: "Lucaas27", body, createdAt: "2026-12-07T12:00:00Z", isBot: false };
    },
  };
}

test("approving a merge shows on the next render, without waiting for GitHub's webhook", async () => {
  const snap = new Snapshot(memory());
  await snap.issues(repo, since, async () => [toIssue(repo, raw(["factory", "factory:pr"]))]);
  const gh = fakeGitHub(["factory", "factory:pr"]);

  await ownerWrite(gh, snap, repo, 5, (l) => [...l, "factory:merge-approved"], undefined, () => new Date("2026-12-07T12:00:00Z"));

  expect(gh.writes).toEqual(["labels:factory,factory:pr,factory:merge-approved"]);
  const [seen] = await snap.issues(repo, since, async () => {
    throw new Error("the snapshot should answer");
  });
  expect(seen!.labels).toContain("factory:merge-approved");
  expect(seen!.updatedAt).toBe("2026-12-07T12:00:00.000Z");
});

test("an answer is in the snapshot's comments at once, and unchanged labels aren't written again", async () => {
  const snap = new Snapshot(memory());
  await snap.issues(repo, since, async () => [toIssue(repo, raw(["factory", "factory:waiting"]))]);
  await snap.comments(repo, 5, async () => []);
  const gh = fakeGitHub(["factory", "factory:waiting"]);

  await ownerWrite(gh, snap, repo, 5, (l) => l, "Use CSV.");

  expect(gh.writes).toEqual(["comment:Use CSV."]);
  expect((await snap.comments(repo, 5, async () => [])).map((c) => c.body)).toEqual(["Use CSV."]);
});
