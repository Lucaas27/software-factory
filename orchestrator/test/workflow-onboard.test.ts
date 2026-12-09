import { expect, test } from "bun:test";
import { TRIGGER_LABEL } from "@factory/shared";
import { FakeGitHub } from "../src/github/fake";
import {
  CI_WORKFLOW_PATH,
  RELEASE_DEP_ISSUE_TITLE,
  DEPENDABOT_AUTOMERGE,
  DEPENDABOT_AUTOMERGE_PATH,
  RELEASERC_PATH,
  RELEASE_PATH,
  RELEASE_WORKFLOW,
  RELEASERC_JSON,
  WORKFLOW_BRANCH,
  proposeWorkflows,
} from "../src/workflow-onboard";

const repo = { owner: "Lucaas27", repo: "my-app" };

test("the workflows the factory adds are the same files this repo runs", async () => {
  const automerge = await Bun.file(new URL("../../.github/workflows/dependabot-automerge.yml", import.meta.url)).text();
  const release = await Bun.file(new URL("../../.github/workflows/release.yml", import.meta.url)).text();
  const releaserc = await Bun.file(new URL("../../.releaserc.json", import.meta.url)).text();
  expect(DEPENDABOT_AUTOMERGE).toBe(automerge);
  expect(RELEASE_WORKFLOW).toBe(release);
  expect(RELEASERC_JSON).toBe(releaserc);
});

test("a repo with CI and no auto-merge workflow gets it in a PR, once", async () => {
  const gh = new FakeGitHub([repo]);
  gh.uploads.set(`Lucaas27/my-app:main:${CI_WORKFLOW_PATH}`, new Uint8Array());
  const first = await proposeWorkflows(gh, repo);
  expect(first).toEqual({
    kind: "opened",
    url: "https://github.com/Lucaas27/my-app/pull/100",
    paths: [DEPENDABOT_AUTOMERGE_PATH, RELEASE_PATH, RELEASERC_PATH],
  });
  expect(new TextDecoder().decode(gh.uploads.get(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${DEPENDABOT_AUTOMERGE_PATH}`))).toBe(DEPENDABOT_AUTOMERGE);
  expect((await proposeWorkflows(gh, repo)).kind).toBe("pending");
  for (const path of [DEPENDABOT_AUTOMERGE_PATH, RELEASE_PATH, RELEASERC_PATH]) gh.uploads.set(`Lucaas27/my-app:main:${path}`, new Uint8Array());
  expect((await proposeWorkflows(gh, repo)).kind).toBe("exists");
});

test("release comes with a default .releaserc.json when the repo has none", async () => {
  const gh = new FakeGitHub([repo]);
  gh.uploads.set(`Lucaas27/my-app:main:${CI_WORKFLOW_PATH}`, new Uint8Array());
  gh.uploads.set(`Lucaas27/my-app:main:${DEPENDABOT_AUTOMERGE_PATH}`, new Uint8Array());
  const opened = await proposeWorkflows(gh, repo);
  expect(opened).toEqual({ kind: "opened", url: "https://github.com/Lucaas27/my-app/pull/100", paths: [RELEASE_PATH, RELEASERC_PATH] });
  expect(new TextDecoder().decode(gh.uploads.get(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${RELEASE_PATH}`))).toBe(RELEASE_WORKFLOW);
  expect(new TextDecoder().decode(gh.uploads.get(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${RELEASERC_PATH}`))).toBe(RELEASERC_JSON);
});

test("release also files one job to add semantic-release as a dev dependency", async () => {
  const gh = new FakeGitHub([repo]);
  gh.uploads.set(`Lucaas27/my-app:main:${CI_WORKFLOW_PATH}`, new Uint8Array());
  gh.uploads.set(`Lucaas27/my-app:main:${DEPENDABOT_AUTOMERGE_PATH}`, new Uint8Array());
  await proposeWorkflows(gh, repo);
  const job = await gh.findIssueByTitle(repo, RELEASE_DEP_ISSUE_TITLE);
  expect(job?.labels).toEqual([TRIGGER_LABEL]);
  expect(job?.body).toContain("semantic-release");
  const before = gh.issues.size;
  await gh.setIssueState(repo, job!.number, "closed");
  await proposeWorkflows(gh, repo);
  expect(gh.issues.size).toBe(before);
});

test("release is left alone when the repo already has a release workflow", async () => {
  const gh = new FakeGitHub([repo]);
  gh.uploads.set(`Lucaas27/my-app:main:${CI_WORKFLOW_PATH}`, new Uint8Array());
  gh.uploads.set(`Lucaas27/my-app:main:${DEPENDABOT_AUTOMERGE_PATH}`, new Uint8Array());
  gh.uploads.set(`Lucaas27/my-app:main:${RELEASE_PATH}`, new Uint8Array());
  expect((await proposeWorkflows(gh, repo)).kind).toBe("exists");
  expect(gh.uploads.has(`Lucaas27/my-app:${WORKFLOW_BRANCH}:${RELEASERC_PATH}`)).toBe(false);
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
