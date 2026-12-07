import { expect, test } from "bun:test";
import { FakeGitHub } from "../src/github/fake";
import { ISSUE_FORM, ISSUE_FORM_PATH, proposeIssueForm } from "../src/issue-form";

const repo = { owner: "Lucaas27", repo: "my-app" };

test("the issue form is proposed once in a PR, labelled for the factory", async () => {
  const gh = new FakeGitHub([repo]);
  const first = await proposeIssueForm(gh, repo);
  expect(first).toEqual({ kind: "opened", url: "https://github.com/Lucaas27/my-app/pull/100" });
  expect(new TextDecoder().decode(gh.uploads.get(`Lucaas27/my-app:chore/factory-issue-form:${ISSUE_FORM_PATH}`))).toBe(ISSUE_FORM);
  expect((await proposeIssueForm(gh, repo)).kind).toBe("pending");
  gh.uploads.set(`Lucaas27/my-app:main:${ISSUE_FORM_PATH}`, new Uint8Array());
  expect((await proposeIssueForm(gh, repo)).kind).toBe("exists");
});

test("the form asks for acceptance criteria and adds the factory label", () => {
  expect(ISSUE_FORM).toContain('labels: ["factory"]');
  expect(ISSUE_FORM).toContain("id: acceptance");
});
