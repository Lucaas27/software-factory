import { expect, test } from "bun:test";
import type { GitHubPort } from "../src/github/port";
import type { JobExecutor } from "../src/executor";
import type { JobFiles } from "../src/files";
import type { Job } from "../src/source/issues";
import { uploadScreenshots } from "../src/screenshots";

// Pins where a screenshot is kept: the panel's Storage when it takes the file (the status then
// holds an `sb:` reference), the repo's screenshot branch only when it doesn't.

const job = { issue: { repo: { owner: "Lucaas27", repo: "my-app" }, number: 3 }, status: { attempt: 1 } } as unknown as Job;
const pr = { number: 9, headSha: "abcdef1234567890" };
const shots = [{ file: "shots/feed.png", caption: "Feed" }];
const executor = { readFile: async () => new Uint8Array([1, 2, 3]) } as unknown as JobExecutor;

function fakeGitHub() {
  const puts: string[] = [];
  const comments: string[] = [];
  const gh = {
    putFile: async (_repo: unknown, file: { path: string }) => {
      puts.push(file.path);
      return `https://github.com/Lucaas27/my-app/blob/factory-screenshots/${file.path}?raw=true`;
    },
    createComment: async (_repo: unknown, _n: number, body: string) => {
      comments.push(body);
      return {};
    },
  } as unknown as GitHubPort;
  return { gh, puts, comments };
}

test("a screenshot the panel stores is kept as an sb: reference and never pushed to the repo", async () => {
  const { gh, puts, comments } = fakeGitHub();
  const files = { put: async (_j: string, _a: number, _k: string, name: string) => `sb:Lucaas27/my-app/3/a1/screenshots/${name}`, jobUrl: () => "https://panel.test/jobs/Lucaas27/my-app/3" } as JobFiles;
  const out = await uploadScreenshots(gh, executor, job, pr, shots, files);
  expect(out.problems).toEqual([]);
  expect(out.uploaded.map((s) => s.url)).toEqual([expect.stringMatching(/^sb:/)]);
  expect(puts).toEqual([]);
  expect(comments.join("\n")).not.toContain("factory-screenshots");
});

test("without panel storage the screenshot goes to the repo's screenshot branch", async () => {
  const { gh, puts } = fakeGitHub();
  const out = await uploadScreenshots(gh, executor, job, pr, shots, null);
  expect(puts).toHaveLength(1);
  expect(out.uploaded[0]!.url).toContain("/factory-screenshots/");
});

test("a panel that refuses the file falls back to the repo's screenshot branch", async () => {
  const { gh, puts } = fakeGitHub();
  const files = { put: async () => null, jobUrl: () => "" } as JobFiles;
  const out = await uploadScreenshots(gh, executor, job, pr, shots, files);
  expect(puts).toHaveLength(1);
  expect(out.uploaded[0]!.url).toContain("/factory-screenshots/");
});
