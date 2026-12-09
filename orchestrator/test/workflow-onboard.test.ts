import { expect, test } from "bun:test";
import { FakeGitHub } from "../src/github/fake";
import {
  CI_WORKFLOW_PATH,
  DEPENDABOT_AUTOMERGE,
  DEPENDABOT_AUTOMERGE_PATH,
  WORKFLOW_BRANCH,
  proposeWorkflows,
} from "../src/workflow-onboard";

const repo = { owner: "Lucaas27", repo: "my-app" };

test("the workflow the factory adds is the same file this repo runs", async () => {
  const own = await Bun.file(new URL("../../.github/workflows/dependabot-automerge.yml", import.meta.url)).text();
  expect(DEPENDABOT_AUTOMERGE).toBe(own);
});

test("a repo with CI and no auto-merge workflow gets it in a PR, once", async () => {
  const gh = new FakeGitHub([repo]);
  gh.uploads.set(`Lucaas27/my-app:main:${CI_WORKFLOW_PATH}`, new Uint8Array());
  const first = await proposeWorkflows(gh, repo);
  expect(first).toEqual({ kind: "opened", url: "https://github.com/Lucaas27/my-app/pull/100" });
  expect(new TextDecoder().decode(gh.uploads.get(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${DEPENDABOT_AUTOMERGE_PATH}`))).toBe(DEPENDABOT_AUTOMERGE);
  expect((await proposeWorkflows(gh, repo)).kind).toBe("pending");
  gh.uploads.set(`Lucaas27/my-app:main:${DEPENDABOT_AUTOMERGE_PATH}`, new Uint8Array());
  expect((await proposeWorkflows(gh, repo)).kind).toBe("exists");
});

test("a repo without a CI workflow is not given an auto-merge that would never run", async () => {
  const gh = new FakeGitHub([repo]);
  expect((await proposeWorkflows(gh, repo)).kind).toBe("no-ci");
  expect(gh.uploads.has(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${DEPENDABOT_AUTOMERGE_PATH}`)).toBe(false);
});

test("the sweep runs on a schedule instead of workflow_run", () => {
  expect(DEPENDABOT_AUTOMERGE).toContain("schedule:");
  expect(DEPENDABOT_AUTOMERGE).not.toMatch(/^  workflow_run:/m);
});
