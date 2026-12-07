import { describe, expect, test } from "bun:test";
import { branchName, parseBranch, pullRequestProblems, slugify, subjectProblems } from "../src/branch";

describe("branch names", () => {
  test("type, issue and slug", () => {
    expect(branchName("fix", 57, "The export button does nothing on Safari!")).toBe("fix/57-the-export-button-does-nothing-on-safari");
    expect(branchName("fix", 9, "The export button does nothing on Safari or Firefox")).toBe("fix/9-the-export-button-does-nothing-on");
    expect(branchName("feat", 42, "Export CSV", 2)).toBe("feat/42-export-csv-a2");
  });
  test("slug of an empty or accented title", () => {
    expect(slugify("???")).toBe("issue");
    expect(slugify("Café déjà vu")).toBe("cafe-deja-vu");
  });
  test("round trip", () => {
    expect(parseBranch("feat/42-export-csv-a2")).toEqual({ type: "feat", issue: 42, slug: "export-csv", attempt: 2 });
    expect(parseBranch("feat/42-export-csv")).toEqual({ type: "feat", issue: 42, slug: "export-csv", attempt: 1 });
    expect(parseBranch("factory/FAC-2")).toBeNull();
  });
});

describe("conventional subjects", () => {
  test("valid and invalid", () => {
    expect(subjectProblems("feat(panel): add inbox")).toEqual([]);
    expect(subjectProblems("fix!: drop node 18")).toEqual([]);
    expect(subjectProblems("Add inbox")).toHaveLength(1);
    expect(subjectProblems("feat: add inbox.")).toHaveLength(1);
  });
  test("a factory PR", () => {
    const ok = { branch: "fix/57-safari-export", title: "fix: make export work on Safari", body: "Closes #57", commitSubjects: ["fix: handle blob urls", "Merge branch 'main' into fix/57-safari-export"] };
    expect(pullRequestProblems(ok, 57)).toEqual([]);
    expect(pullRequestProblems({ ...ok, body: "nothing" }, 57)).toHaveLength(1);
    expect(pullRequestProblems({ ...ok, branch: "fix/58-x" }, 57)).toHaveLength(1);
    expect(pullRequestProblems({ ...ok, commitSubjects: ["wip"] }, 57)).toHaveLength(1);
  });
});
