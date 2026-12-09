import { describe, expect, test } from "bun:test";
import type { GitHubPort, RepoRef } from "../src/github/port";
import { branchIsFinished, sweepBranches } from "../src/branch-sweep";

const repo: RepoRef = { owner: "Lucaas27", repo: "software-factory" };
type Pr = { state: "open" | "closed"; merged: boolean };

/** A GitHub stand-in with just the calls the sweep makes. */
const stub = (branches: string[], prsBy: Record<string, Pr[]>, issues: Record<number, "open" | "closed"> = {}) => {
  const deleted: string[] = [];
  const gh = {
    defaultBranch: async () => "main",
    branches: async () => branches,
    pullsForBranch: async (_r: RepoRef, b: string) => prsBy[b] ?? [],
    issue: async (_r: RepoRef, n: number) => ({ state: issues[n] ?? "open" }),
    deleteBranch: async (_r: RepoRef, b: string) => {
      deleted.push(b);
    },
  } as unknown as GitHubPort;
  return { gh, deleted };
};

describe("branchIsFinished", () => {
  test("keeps branches with no PR or an open PR", () => {
    expect(branchIsFinished([], true, true)).toBe(false);
    expect(branchIsFinished([{ state: "open", merged: false }], true, true)).toBe(false);
  });
  test("a merged PR is finished", () => {
    expect(branchIsFinished([{ state: "closed", merged: true }], false, false)).toBe(true);
  });
  test("a closed, unmerged PR is finished only when its issue is closed or superseded", () => {
    const closed = [{ state: "closed" as const, merged: false }];
    expect(branchIsFinished(closed, false, false)).toBe(false);
    expect(branchIsFinished(closed, true, false)).toBe(true);
    expect(branchIsFinished(closed, false, true)).toBe(true);
  });
});

describe("sweepBranches", () => {
  test("deletes a merged factory branch and keeps a branch of an open PR", async () => {
    const { gh, deleted } = stub(["feat/1-add-export", "fix/2-bug"], { "feat/1-add-export": [{ state: "closed", merged: true }], "fix/2-bug": [{ state: "open", merged: false }] });
    const report = await sweepBranches(gh, [repo]);
    expect(deleted).toEqual(["feat/1-add-export"]);
    expect(report.deleted).toEqual(["Lucaas27/software-factory:feat/1-add-export"]);
  });

  test("keeps a stopped attempt whose issue is still open, deletes it once the issue closes", async () => {
    const prs = { "fix/3-thing": [{ state: "closed" as const, merged: false }] };
    expect((await sweepBranches(stub(["fix/3-thing"], prs, { 3: "open" }).gh, [repo])).deleted).toEqual([]);
    const closed = stub(["fix/3-thing"], prs, { 3: "closed" });
    await sweepBranches(closed.gh, [repo]);
    expect(closed.deleted).toEqual(["fix/3-thing"]);
  });

  test("deletes an older attempt once a newer one exists for the same issue", async () => {
    const prs = { "feat/4-x": [{ state: "closed" as const, merged: false }], "feat/4-x-a2": [{ state: "open" as const, merged: false }] };
    const { gh, deleted } = stub(["feat/4-x", "feat/4-x-a2"], prs, { 4: "open" });
    await sweepBranches(gh, [repo]);
    expect(deleted).toEqual(["feat/4-x"]);
  });

  test("never touches the default branch or names that aren't factory branches", async () => {
    const { gh, deleted } = stub(["main", "claude/project-thread-abc"], { main: [{ state: "closed", merged: true }], "claude/project-thread-abc": [{ state: "closed", merged: true }] });
    await sweepBranches(gh, [repo]);
    expect(deleted).toEqual([]);
  });

  test("stops at the per-sweep limit and reports errors per repo without stopping", async () => {
    const names = ["feat/1-a", "feat/2-b", "feat/3-c"];
    const prs = Object.fromEntries(names.map((n) => [n, [{ state: "closed" as const, merged: true }]]));
    const { gh, deleted } = stub(names, prs);
    await sweepBranches(gh, [repo], 2);
    expect(deleted).toHaveLength(2);
    const broken = { ...gh, defaultBranch: async () => { throw new Error("boom"); } } as unknown as GitHubPort;
    expect((await sweepBranches(broken, [repo])).errors).toEqual(["Lucaas27/software-factory: boom"]);
  });
});
