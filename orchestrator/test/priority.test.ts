import { beforeEach, describe, expect, test } from "bun:test";
import { FakeGitHub } from "../src/github/fake";
import { IssueSource, type Placement } from "../src/source/issues";

const app = { owner: "Lucaas27", repo: "my-app" };
const placement: Placement = { harness: "claude", model: "claude-sonnet-5-5", executor: "local", budgetUsd: null };

describe("prioritised queued issues", () => {
  let gh: FakeGitHub;
  let source: IssueSource;
  beforeEach(() => {
    gh = new FakeGitHub([app]);
    source = new IssueSource(gh, ["Lucaas27"], "mac");
  });

  test("a prioritised issue is claimed before older queued issues, lowest number first among prioritised", async () => {
    gh.file(app, { title: "one", labels: ["factory"] }); // #1
    gh.file(app, { title: "two", labels: ["factory"] }); // #2
    gh.file(app, { title: "three", labels: ["factory", "factory:prioritise"] }); // #3
    gh.file(app, { title: "four", labels: ["factory", "factory:prioritise"] }); // #4
    gh.file(app, { title: "five", labels: ["factory"] }); // #5
    expect((await source.candidates([app])).map((c) => c.issue.number)).toEqual([3, 4, 1, 2, 5]);
  });

  test("claiming clears the priority flag; the rest of the queue keeps its order", async () => {
    gh.file(app, { title: "one", labels: ["factory"] }); // #1
    gh.file(app, { title: "two", labels: ["factory", "factory:prioritise"] }); // #2
    const [first] = await source.candidates([app]);
    expect(first!.issue.number).toBe(2);
    const job = await source.claim(first!, placement);
    expect(job.issue.labels).not.toContain("factory:prioritise");
    expect(job.issue.labels).toContain("factory:queued");
    const issue = await gh.issue(app, 2);
    expect(issue.labels).not.toContain("factory:prioritise");
    expect((await source.candidates([app])).map((c) => c.issue.number)).toEqual([1]);
  });
});
