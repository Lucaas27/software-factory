import { expect, test } from "bun:test";
import { FRESH_MS, Snapshot, supabaseSnapshotStore, type SnapshotStore } from "../lib/snapshot";

const memory = (): SnapshotStore => {
  const m = new Map<string, unknown>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const repo = { owner: "Lucaas27", repo: "my-app" };
const rawIssue = (number: number, labels: string[], updated = "2026-12-07T10:00:00Z") => ({
  number, title: `t${number}`, body: "", html_url: `https://github.com/Lucaas27/my-app/issues/${number}`, state: "open",
  labels: labels.map((name) => ({ name })), user: { login: "Lucaas27" }, assignees: [], updated_at: updated, node_id: `I_${number}`,
});
const payloadRepo = { name: "my-app", owner: { login: "Lucaas27" } };

test("reads come from the snapshot until it is old, and webhooks keep it current", async () => {
  let now = Date.parse("2026-12-07T12:00:00Z");
  const snap = new Snapshot(memory(), () => now);
  let loads = 0;
  const load = async () => {
    loads++;
    return [];
  };
  const since = "2026-11-07T00:00:00Z";
  expect(await snap.issues(repo, since, load)).toEqual([]);
  await snap.apply("issues", { action: "labeled", repository: payloadRepo, issue: rawIssue(5, ["factory"]), sender: { login: "Lucaas27" } });
  const seen = await snap.issues(repo, since, load);
  expect(seen.map((i) => [i.number, i.labels])).toEqual([[5, ["factory"]]]);
  expect(loads).toBe(1);

  now += FRESH_MS + 1;
  await snap.issues(repo, since, load);
  expect(loads).toBe(2); // re-read from GitHub, so a missed webhook heals
});

test("comment webhooks add, edit and remove comments in the snapshot", async () => {
  const snap = new Snapshot(memory());
  const comment = (id: number, body: string) => ({ id, body, created_at: "2026-12-07T10:00:00Z", user: { login: "factory[bot]", type: "Bot" } });
  expect(await snap.comments(repo, 5, async () => [])).toEqual([]);
  const base = { repository: payloadRepo, issue: rawIssue(5, ["factory"]) };
  await snap.apply("issue_comment", { ...base, action: "created", comment: comment(1, "a") });
  await snap.apply("issue_comment", { ...base, action: "edited", comment: comment(1, "b") });
  await snap.apply("issue_comment", { ...base, action: "created", comment: comment(2, "c") });
  await snap.apply("issue_comment", { ...base, action: "deleted", comment: comment(2, "c") });
  const list = await snap.comments(repo, 5, async () => {
    throw new Error("should not reach GitHub");
  });
  expect(list.map((c) => [c.id, c.body, c.isBot])).toEqual([[1, "b", true]]);
});

test("the Supabase store fetches a value only when its row changed, and drops expired ones", async () => {
  const rows = new Map<string, { value: { exp: number; v: unknown }; updated_at: string }>();
  const calls: string[] = [];
  let now = 1_800_000_000_000;
  const call = async (method: "GET" | "POST", query: string, body?: unknown) => {
    calls.push(`${method} ${decodeURIComponent(query)}`);
    if (method === "POST") {
      const b = body as { key: string; value: { exp: number; v: unknown }; updated_at: string };
      rows.set(b.key, { value: b.value, updated_at: b.updated_at.replace("Z", "+00:00") });
      return null;
    }
    const key = decodeURIComponent(/key=eq\.([^&]+)/.exec(query)![1]!);
    const row = rows.get(key);
    if (!row) return [];
    return query.includes("select=value") ? [row] : [{ updated_at: row.updated_at }];
  };
  const writer = supabaseSnapshotStore(call, () => now);
  const reader = supabaseSnapshotStore(call, () => now);
  expect(await reader.get("issues:a/b")).toBeNull();
  await writer.set("issues:a/b", { n: 1 });
  expect(await reader.get("issues:a/b")).toEqual({ n: 1 });
  calls.length = 0;
  expect(await reader.get("issues:a/b")).toEqual({ n: 1 });
  expect(calls).toEqual(["GET ?key=eq.snap:issues:a/b&select=updated_at"]);
  now += 1000;
  await writer.set("issues:a/b", { n: 2 });
  expect(await reader.get("issues:a/b")).toEqual({ n: 2 });
  now += 25 * 3600 * 1000;
  expect(await reader.get("issues:a/b")).toBeNull();
});
