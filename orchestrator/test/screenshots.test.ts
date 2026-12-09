import { expect, test } from "bun:test";
import type { GitHubPort } from "../src/github/port";
import type { JobExecutor } from "../src/executor";
import type { Job } from "../src/source/issues";
import { uploadScreenshots } from "../src/screenshots";

// Screenshots are kept only on the repo's screenshot branch, and the PR comment shows them inline.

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

test("a screenshot is kept on the repo's screenshot branch and shown inline on the PR", async () => {
  const { gh, puts, comments } = fakeGitHub();
  const out = await uploadScreenshots(gh, executor, job, pr, shots);
  expect(out.problems).toEqual([]);
  expect(puts).toEqual(["issue-3/a1/abcdef123456-1-feed.png"]);
  expect(out.uploaded[0]!.url).toContain("/factory-screenshots/");
  expect(comments[0]).toContain("![Feed](https://github.com/Lucaas27/my-app/blob/factory-screenshots/");
  expect(comments.join("\n")).not.toContain("sb:");
});

test("no screenshots means no branch write and no comment", async () => {
  const { gh, puts, comments } = fakeGitHub();
  const out = await uploadScreenshots(gh, executor, job, pr, []);
  expect(out.uploaded).toEqual([]);
  expect(puts).toEqual([]);
  expect(comments).toEqual([]);
});

test("a failed write is reported as a problem, and the others still go up", async () => {
  const { gh, puts } = fakeGitHub();
  let calls = 0;
  const flaky = {
    ...gh,
    putFile: (repo: never, file: Parameters<GitHubPort["putFile"]>[1]) => (++calls === 1 ? Promise.reject(new Error("boom")) : gh.putFile(repo, file)),
  } as unknown as GitHubPort;
  const out = await uploadScreenshots(flaky, executor, job, pr, [...shots, { file: "shots/b.png", caption: "B" }]);
  expect(out.problems).toEqual(["shots/feed.png: boom"]);
  expect(out.uploaded).toHaveLength(1);
  expect(puts).toHaveLength(1);
});
