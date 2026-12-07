import { beforeEach, describe, expect, test } from "bun:test";
import { FakeGitHub } from "../src/github/fake";
import { dependencyRefs, openDependencies } from "../src/source/dependencies";
import { IssueSource } from "../src/source/issues";

const app = { owner: "Lucaas27", repo: "my-app" };
const other = { owner: "Lucaas27", repo: "api" };
const refs = (body: string, number = 99) => dependencyRefs({ repo: app, number, body }).map((r) => `${r.repo.repo}#${r.number}`);

describe("dependencyRefs", () => {
  test("reads a Depends on line", () => {
    expect(refs("Depends on: #83, #66, #67, #114\n\n## Goal\nSee #5.")).toEqual(["my-app#83", "my-app#66", "my-app#67", "my-app#114"]);
  });

  test("reads Blocked by, bold, bullets, other repos and URLs", () => {
    expect(refs("- **Blocked by** #4 and Lucaas27/api#7")).toEqual(["my-app#4", "api#7"]);
    expect(refs("Blocked by https://github.com/Lucaas27/api/issues/9")).toEqual(["api#9"]);
  });

  test("reads a list under the line", () => {
    expect(refs("Depends on:\n- #1\n- #2\n\nThen #3 is mentioned")).toEqual(["my-app#1", "my-app#2"]);
  });

  test("ignores other mentions, code blocks, comments and itself", () => {
    expect(refs("Related to #4. Follows #5.")).toEqual([]);
    expect(refs("```\nDepends on: #1\n```\n<!-- Depends on: #2 -->")).toEqual([]);
    expect(refs("Depends on: #99, #3, #3", 99)).toEqual(["my-app#3"]);
  });
});

describe("claiming waits for dependencies", () => {
  let gh: FakeGitHub;
  let source: IssueSource;
  beforeEach(() => {
    gh = new FakeGitHub([app, other]);
    source = new IssueSource(gh, ["Lucaas27"], "mac");
  });

  test("an issue with an open dependency in its body isn't a candidate until it closes", async () => {
    gh.file(app, { title: "Backend scaffold", labels: ["factory"] }); // #1
    gh.file(app, { title: "Viator adapter", body: "Depends on: #1", labels: ["factory"] }); // #2
    const blocked: { issue: { number: number }; waitingFor: string[] }[] = [];
    expect((await source.candidates([app], blocked as never)).map((c) => c.issue.number)).toEqual([1]);
    expect(blocked.map((b) => [b.issue.number, b.waitingFor])).toEqual([[2, ["#1"]]]);
    await gh.setIssueState(app, 1, "closed");
    expect((await source.candidates([app])).map((c) => c.issue.number)).toEqual([2]);
  });

  test("GitHub's Blocked by links hold an issue too", async () => {
    gh.file(other, { title: "API", labels: [] }); // api#1
    gh.file(app, { title: "Client", labels: ["factory"] }); // my-app#1
    gh.block(app, 1, { ...other, number: 1 });
    expect(await source.candidates([app])).toEqual([]);
    expect(await openDependencies(gh, await gh.issue(app, 1))).toEqual(["Lucaas27/api#1"]);
    await gh.setIssueState(other, 1, "closed");
    expect((await source.candidates([app])).map((c) => c.issue.number)).toEqual([1]);
  });

  test("a dependency the factory can't read holds the issue", async () => {
    gh.file(app, { title: "x", body: "Depends on: #40", labels: ["factory"] });
    const blocked: { waitingFor: string[] }[] = [];
    expect(await source.candidates([app], blocked as never)).toEqual([]);
    expect(blocked[0]!.waitingFor).toEqual(["#40 (can't read it)"]);
  });
});
