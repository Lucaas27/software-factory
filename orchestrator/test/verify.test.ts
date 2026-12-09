import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClaudeLine } from "../src/agents/claude";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { EVIDENCE_MARKER } from "../src/mcp/report";
import { verify } from "../src/mcp/verify";
import { uploadScreenshots } from "../src/screenshots";

function repo(recipe?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "verify-"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir });
  git("init", "-q");
  if (recipe) {
    mkdirSync(join(dir, ".factory"));
    writeFileSync(join(dir, ".factory", "setup.json"), JSON.stringify(recipe));
  }
  writeFileSync(join(dir, "a.txt"), "a");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return dir;
}

test("verify runs the recipe's checks at HEAD and reports evidence", async () => {
  const dir = repo({ checks: ["true", { name: "lint", run: "echo bad lint; exit 3" }] });
  const { evidence, text } = await verify(dir);
  expect(evidence?.passed).toBe(false);
  expect(evidence?.checks).toEqual([
    { name: "true", command: "true", exitCode: 0 },
    { name: "lint", command: "echo bad lint; exit 3", exitCode: 3 },
  ]);
  expect(evidence?.sha).toMatch(/^[0-9a-f]{40}$/);
  expect(text).toContain("bad lint");
});

test("verify uses the agent's commands without a recipe, and an unclean tree never passes", async () => {
  const dir = repo();
  expect((await verify(dir)).evidence).toBeNull();
  expect((await verify(dir, [{ name: "ok", run: "true" }])).evidence?.passed).toBe(true);
  writeFileSync(join(dir, "b.txt"), "uncommitted");
  const dirty = await verify(dir, [{ name: "ok", run: "true" }]);
  expect(dirty.evidence?.passed).toBe(false);
  expect(dirty.evidence?.clean).toBe(false);
});

test("evidence is read from a tool result, and verify calls are spotted", () => {
  const evidence = { sha: "a".repeat(40), passed: true, clean: true, checks: [] };
  const call = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__factory__verify", input: {} }] } });
  const result = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: `Ran 1 check\n${EVIDENCE_MARKER}${JSON.stringify(evidence)}` }] }] } });
  expect(parseClaudeLine(call)).toContainEqual({ kind: "verify-call", id: "t1" });
  expect(parseClaudeLine(result)).toContainEqual({ kind: "evidence", toolUseId: "t1", evidence });
});

test("screenshots go to the screenshots branch and onto the PR", async () => {
  const app = { owner: "Lucaas27", repo: "my-app" };
  const gh = new FakeGitHub([app]);
  gh.file(app, { title: "x", labels: [] });
  gh.file(app, { title: "the PR", labels: [] });
  const exec = new NullExecutor();
  exec.files.set("shots/home.png", new Uint8Array([1, 2, 3]));
  const job = { issue: await gh.issue(app, 1), status: { attempt: 2 } as never, statusCommentId: 1 };
  const { uploaded, problems } = await uploadScreenshots(gh, exec, job, { number: 2, headSha: "0123456789abcdef" }, [
    { file: "shots/home.png", caption: "Home page" },
    { file: "missing.png", caption: "Nope" },
  ]);
  expect(uploaded).toEqual([{ url: "https://github.com/Lucaas27/my-app/blob/factory-screenshots/issue-1/a2/0123456789ab-1-home.png?raw=true", caption: "Home page" }]);
  expect(problems).toEqual(["missing.png: no file missing.png"]);
  expect((await gh.comments(app, 2)).at(-1)!.body).toContain("![Home page](https://github.com/Lucaas27/my-app/blob/factory-screenshots/");
});
