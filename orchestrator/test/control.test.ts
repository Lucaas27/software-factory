import { expect, test } from "bun:test";
import { Control } from "../src/control";
import { FakeGitHub } from "../src/github/fake";

const repo = { owner: "Lucaas27", repo: "control-race" };

test("controls created at the same moment share one control issue", async () => {
  const gh = new FakeGitHub([repo]);
  const numbers = await Promise.all([1, 2, 3, 4, 5].map(() => new Control(gh, repo).ensure()));
  expect(new Set(numbers).size).toBe(1);
  expect((await gh.recentIssues(repo, new Date(0).toISOString())).filter((i) => i.title === "Factory control")).toHaveLength(1);
});
