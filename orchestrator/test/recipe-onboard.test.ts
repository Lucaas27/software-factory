import { expect, test } from "bun:test";
import { FakeGitHub } from "../src/github/fake";
import { RECIPE_PATH } from "../src/recipe";
import { RECIPE_ISSUE_TITLE, proposeSetupRecipe } from "../src/recipe-onboard";

const repo = { owner: "Lucaas27", repo: "my-app" };

test("a repo with code and no recipe gets one recipe job, labelled for the factory, and never a second", async () => {
  const gh = new FakeGitHub([repo]);
  gh.branchHeads.set("Lucaas27/my-app:main", "abc");
  const first = await proposeSetupRecipe(gh, repo);
  expect(first.kind).toBe("filed");
  const issue = (await gh.findIssueByTitle(repo, RECIPE_ISSUE_TITLE))!;
  expect(issue.labels).toEqual(["factory"]);
  expect(issue.body).toContain(RECIPE_PATH);
  expect((await proposeSetupRecipe(gh, repo)).kind).toBe("filed-before");
  // Closed by the owner: still not filed again.
  await gh.setIssueState(repo, issue.number, "closed");
  expect((await proposeSetupRecipe(gh, repo)).kind).toBe("filed-before");
});

test("a repo that has a recipe, or no commits yet, gets nothing", async () => {
  const gh = new FakeGitHub([repo]);
  expect((await proposeSetupRecipe(gh, repo)).kind).toBe("empty");
  gh.branchHeads.set("Lucaas27/my-app:main", "abc");
  gh.uploads.set(`Lucaas27/my-app:main:${RECIPE_PATH}`, new Uint8Array());
  expect((await proposeSetupRecipe(gh, repo)).kind).toBe("exists");
  expect(await gh.findIssueByTitle(repo, RECIPE_ISSUE_TITLE)).toBeNull();
});
