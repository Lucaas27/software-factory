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
  expect(evidence?.checks).toEqual([{ name: "true", exitCode: 0 }, { name: "lint", exitCode: 3 }]);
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

test("with the panel's Storage, screenshots go there and the PR links to the panel; a failed upload is a problem, never a branch", async () => {
  const app = { owner: "Lucaas27", repo: "my-app" };
  const gh = new FakeGitHub([app]);
  gh.file(app, { title: "x", labels: [] });
  gh.file(app, { title: "the PR", labels: [] });
  const exec = new NullExecutor();
  exec.files.set("shots/home.png", new Uint8Array([1, 2, 3]));
  exec.files.set("shots/menu.png", new Uint8Array([4]));
  const job = { issue: await gh.issue(app, 1), status: { attempt: 2 } as never, statusCommentId: 1 };
  const put: string[] = [];
  const files = {
    put: async (key: string, attempt: number, kind: string, name: string, _b: Uint8Array, type: string) => {
      put.push(`${key} a${attempt} ${kind} ${name} ${type}`);
      return name.includes("menu") ? null : `sb:Lucaas27/my-app/1/a2/screenshots/${name}`;
    },
    jobUrl: () => "https://panel.test/jobs/Lucaas27/my-app/1",
  };
  const { uploaded, problems } = await uploadScreenshots(gh, exec, job, { number: 2, headSha: "0123456789abcdef" }, [
    { file: "shots/home.png", caption: "Home page" },
    { file: "shots/menu.png", caption: "Menu" },
  ], files);
  expect(put[0]).toBe("Lucaas27/my-app#1 a2 screenshot 0123456789ab-1-home.png image/png");
  expect(uploaded[0]).toEqual({ url: "sb:Lucaas27/my-app/1/a2/screenshots/0123456789ab-1-home.png", caption: "Home page" });
  expect(uploaded).toHaveLength(1);
  expect(problems).toEqual(["shots/menu.png: the panel couldn't store it"]);
  const body = (await gh.comments(app, 2)).at(-1)!.body;
  expect(body).toContain("In the panel: https://panel.test/jobs/Lucaas27/my-app/1");
  expect(body).toContain("- Home page");
  expect(body).not.toContain("github.com");
});
