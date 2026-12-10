import { describe, expect, test } from "bun:test";
import { newestRuns, RestGitHub } from "../src/github/rest";

type Call = { method: string; path: string };

// Stubs the GitHub request layer and records every call, so the merge path can be checked offline.
const stub = (pull: { head: string; headRepo: string | null; base: string; baseRepo: string }, openWithHead: unknown[] = []) => {
  const calls: Call[] = [];
  const gh = new RestGitHub(async () => "token", "app");
  (gh as unknown as { call: (method: string, path: string) => Promise<{ json: unknown }> }).call = async (method, path) => {
    calls.push({ method, path });
    if (method === "GET" && path.endsWith("/pulls/7")) {
      return { json: { head: { ref: pull.head, repo: pull.headRepo ? { full_name: pull.headRepo } : null }, base: { ref: pull.base, repo: { full_name: pull.baseRepo } } } };
    }
    if (method === "PUT") return { json: { sha: "merge-sha" } };
    if (method === "GET" && path.includes("/pulls?state=")) return { json: openWithHead };
    if (method === "DELETE") return { json: {} };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { gh, calls };
};

const repo = { owner: "Lucaas27", repo: "software-factory" };
const same = { head: "feat/1-x", headRepo: "Lucaas27/software-factory", base: "main", baseRepo: "Lucaas27/software-factory" };

describe("RestGitHub.mergePull branch cleanup", () => {
  test("deletes the head branch after a same-repo merge", async () => {
    const { gh, calls } = stub(same);
    expect(await gh.mergePull(repo, 7, { sha: "abc", title: "feat: x (#7)" })).toBe("merge-sha");
    expect(calls.at(-1)).toEqual({ method: "DELETE", path: "/repos/Lucaas27/software-factory/git/refs/heads/feat/1-x" });
  });

  test("keeps the branch when another open PR uses it", async () => {
    const { gh, calls } = stub(same, [{ state: "open", merged_at: null }]);
    await gh.mergePull(repo, 7, { sha: "abc", title: "t" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  test("never deletes the default branch or a fork's branch", async () => {
    const onDefault = stub({ ...same, head: "main" });
    await onDefault.gh.mergePull(repo, 7, { sha: "abc", title: "t" });
    expect(onDefault.calls.some((c) => c.method === "DELETE")).toBe(false);

    const fork = stub({ ...same, headRepo: "someone/software-factory" });
    await fork.gh.mergePull(repo, 7, { sha: "abc", title: "t" });
    expect(fork.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  test("a failed delete does not fail the merge", async () => {
    const { gh, calls } = stub(same);
    const inner = (gh as unknown as { call: (m: string, p: string) => Promise<unknown> }).call;
    (gh as unknown as { call: (m: string, p: string) => Promise<unknown> }).call = (m, p) => (m === "DELETE" ? Promise.reject(new Error("422")) : inner(m, p));
    expect(await gh.mergePull(repo, 7, { sha: "abc", title: "t" })).toBe("merge-sha");
    expect(calls.some((c) => c.method === "PUT")).toBe(true);
  });
});

describe("newestRuns", () => {
  test("keeps only the newest run per check name", () => {
    const kept = newestRuns([
      { id: 1, name: "ci", started_at: "2026-12-09T23:41:16Z" },
      { id: 2, name: "ci", started_at: "2026-12-10T09:56:23Z" },
      { id: 3, name: "lint", started_at: "2026-12-09T23:41:16Z" },
    ]);
    expect(kept.map((r) => r.id).sort()).toEqual([2, 3]);
  });
  test("breaks a tie on the newer id", () => {
    expect(newestRuns([{ id: 5, name: "ci", started_at: null }, { id: 9, name: "ci", started_at: null }]).map((r) => r.id)).toEqual([9]);
  });
});

describe("RestGitHub.checks", () => {
  test("a billing-blocked run that a newer run replaced is not reported", async () => {
    const gh = new RestGitHub(async () => "token", "app");
    (gh as unknown as { call: (m: string, p: string) => Promise<{ json: unknown }> }).call = async (_m, path) => {
      if (path.includes("/check-runs?")) {
        return { json: { check_runs: [
          { id: 1, name: "ci", status: "completed", conclusion: "failure", started_at: "2026-12-09T23:41:16Z" },
          { id: 2, name: "ci", status: "completed", conclusion: "success", started_at: "2026-12-10T09:56:23Z" },
        ] } };
      }
      if (path.endsWith("/status")) return { json: { statuses: [] } };
      if (path.includes("/annotations")) return { json: [{ message: "The job was not started because recent account payments have failed or your spending limit needs to be increased." }] };
      throw new Error(`unexpected ${path}`);
    };
    const checks = await gh.checks({ owner: "Lucaas27", repo: "software-factory" }, "abc");
    expect(checks).toEqual({ passed: ["ci"], pending: [], failed: [], blocked: [] });
  });
});
