import { expect, test } from "bun:test";
import { BACKLOG_LABEL, IDEA_LABEL } from "@factory/shared";
import { configSchema } from "../src/config";
import { Control } from "../src/control";
import { NullExecutor } from "../src/executor";
import { FakeGitHub } from "../src/github/fake";
import { conversation, createBacklog, pmSpend, seedIfEmpty, createdIssues, needsReply, parsePmOutput, proposedBacklog, type PmRunner } from "../src/ideas";
import { Orchestrator } from "../src/loop";
import { pmArgs } from "../src/pm-runner";

const app = { owner: "Lucaas27", repo: "my-app" };
const control = { owner: "Lucaas27", repo: "software-factory" };
const config = configSchema.parse({ owners: ["Lucaas27"], controlRepo: "Lucaas27/software-factory" });
const plan = { reply: "Here is a plan.", backlog: [{ title: "Add CSV export", body: "Owners want their data.", acceptance: ["Export downloads a CSV"], type: "feat" }] };
const answer = (o: unknown) => `Thinking…\n\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;

async function setup(pm: PmRunner) {
  const gh = new FakeGitHub([app, control]);
  await new Control(gh, control).saveSettings({ models: { claude: "claude-sonnet-5-5" }, repos: { "Lucaas27/my-app": { enabled: true, merge: "off", requireBugbot: false } } });
  const orch = new Orchestrator(gh, config, { local: new NullExecutor(), box: new NullExecutor() }, "mac", "test", () => new Date(), undefined, pm);
  return { gh, orch };
}

test("the PM answers an owner's idea once, and again after each owner reply", async () => {
  const prompts: string[] = [];
  const { gh, orch } = await setup(async ({ prompt, model }) => {
    prompts.push(`${model}:${prompt}`);
    return answer(prompts.length === 1 ? { reply: "Who is it for?", backlog: null } : plan);
  });
  gh.file(app, { title: "Data export", body: "Let owners export data", labels: [IDEA_LABEL] });
  await orch.tick();
  await orch.ideasSettled();
  await orch.tick();
  await orch.ideasSettled();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toStartWith("claude-sonnet-5-5:");
  expect(prompts[0]).toContain("Let owners export data");
  gh.say(app, 1, "Lucaas27", "Shop owners, CSV is enough");
  gh.say(app, 1, "someone-else", "me too");
  await orch.tick();
  await orch.ideasSettled();
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("You (PM)\n\nWho is it for?");
  const comments = await gh.comments(app, 1);
  expect(proposedBacklog(comments)?.items.map((i) => i.title)).toEqual(["Add CSV export"]);
  expect(comments.at(-1)!.body).toContain("### Proposed backlog");
});

test("creating the backlog files unlabelled-for-build issues once and doesn't wake the PM", async () => {
  const { gh, orch } = await setup(async () => answer(plan));
  gh.file(app, { title: "Data export", labels: [IDEA_LABEL] });
  await orch.tick();
  await orch.ideasSettled();
  expect(await createBacklog(gh, app, 1)).toEqual([2]);
  const made = await gh.issue(app, 2);
  expect(made.labels).toEqual([BACKLOG_LABEL]);
  expect(made.body).toContain("1. Export downloads a CSV");
  expect(made.body).toContain("Part of #1.");
  const comments = await gh.comments(app, 1);
  expect(createdIssues(comments)).toEqual([2]);
  expect(proposedBacklog(comments)).toBeNull();
  expect(await createBacklog(gh, app, 1)).toEqual([]);
  const idea = await gh.issue(app, 1);
  expect(needsReply(idea, [...comments, { ...comments.at(-1)!, author: "Lucaas27", isBot: false }], ["Lucaas27"])).toBe(false);
  expect(conversation(idea, comments).some((m) => m.body.includes("Created the backlog"))).toBe(false);
});

test("creating a backlog in a repo with no commits gives it a README first, once", async () => {
  const gh = new FakeGitHub([app]);
  expect(await seedIfEmpty(gh, app)).toBe(true);
  expect(new TextDecoder().decode(gh.uploads.get("Lucaas27/my-app:main:README.md"))).toBe("# my-app\n");
  expect(await seedIfEmpty(gh, app)).toBe(false);
});

test("a PM that fails says so on the idea instead of going quiet", async () => {
  const { gh, orch } = await setup(async () => {
    throw new Error("claude exited with 1");
  });
  gh.file(app, { title: "x", labels: [IDEA_LABEL] });
  await orch.tick();
  await orch.ideasSettled();
  expect((await gh.comments(app, 1)).at(-1)!.body).toContain("claude exited with 1");
});

test("the PM's answer is read from its last JSON block, or taken as plain text", () => {
  expect(parsePmOutput(answer(plan)).backlog).toHaveLength(1);
  expect(parsePmOutput("Just text")).toEqual({ reply: "Just text", backlog: null });
});

test("the PM can only read and search files", () => {
  const args = pmArgs("hi", "claude-sonnet-5-5");
  expect(args[args.indexOf("--allowedTools") + 1]).toBe("Read,Grep,Glob,LS");
  expect(args[args.indexOf("--disallowedTools") + 1]).toContain("Bash");
  expect(args[args.indexOf("--disallowedTools") + 1]).toContain("Write");
});

test("each PM reply notes what it cost, out of sight", async () => {
  const { gh, orch } = await setup(async () => ({ text: answer({ reply: "Who is it for?", backlog: null }), costUsd: 0.1234 }));
  gh.file(app, { title: "Data export", labels: [IDEA_LABEL] });
  await orch.tick();
  await orch.ideasSettled();
  const comments = await gh.comments(app, 1);
  expect(pmSpend(comments)).toEqual([{ at: comments.at(-1)!.createdAt, usd: 0.1234 }]);
  expect(conversation(await gh.issue(app, 1), comments).at(-1)!.body).toBe("Who is it for?");
});

test("the PM answers one idea at a time, and the machine counts as busy meanwhile", async () => {
  let live = 0;
  let most = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { gh, orch } = await setup(async () => {
    most = Math.max(most, ++live);
    await gate;
    live--;
    return answer({ reply: "Who is it for?", backlog: null });
  });
  gh.file(app, { title: "One", labels: [IDEA_LABEL] });
  gh.file(app, { title: "Two", labels: [IDEA_LABEL] });
  await orch.tick();
  await Bun.sleep(10);
  expect(orch.busy).toBe(true);
  release();
  await orch.ideasSettled();
  expect(most).toBe(1);
  expect(orch.busy).toBe(false);
  expect((await gh.comments(app, 2)).length).toBe(1);
});

test("the PM continues its last session with only what's new, and starts fresh if that fails", async () => {
  const calls: { session: string | null; prompt: string }[] = [];
  let failResume = false;
  const { gh, orch } = await setup(async ({ prompt, session }) => {
    calls.push({ session: session ?? null, prompt });
    if (session && failResume) throw new Error("No conversation found");
    return { text: answer({ reply: `Reply ${calls.length}`, backlog: null }), costUsd: 0.01, sessionId: `sess-${calls.length}` };
  });
  gh.file(app, { title: "Data export", body: "Let owners export data", labels: [IDEA_LABEL] });
  await orch.tick();
  await orch.ideasSettled();
  gh.say(app, 1, "Lucaas27", "For shop owners");
  await orch.tick();
  await orch.ideasSettled();
  expect(calls[1]).toEqual({ session: "sess-1", prompt: "## Lucaas27\n\nFor shop owners" });
  failResume = true;
  gh.say(app, 1, "Lucaas27", "CSV only");
  await orch.tick();
  await orch.ideasSettled();
  expect(calls.slice(2).map((c) => c.session)).toEqual(["sess-2", null]);
  expect(calls[3]!.prompt).toContain("CSV only");
  expect(calls[3]!.prompt).toContain("Let owners export data");
  expect(conversation(await gh.issue(app, 1), await gh.comments(app, 1)).at(-1)!.body).toBe("Reply 4");
});
