import { expect, test } from "bun:test";
import { Control, leaseFor } from "../src/control";
import { FakeGitHub } from "../src/github/fake";

const repo = { owner: "Lucaas27", repo: "control-race" };

test("controls created at the same moment share one control issue", async () => {
  const gh = new FakeGitHub([repo]);
  const numbers = await Promise.all([1, 2, 3, 4, 5].map(() => new Control(gh, repo).ensure()));
  expect(new Set(numbers).size).toBe(1);
  expect((await gh.recentIssues(repo, new Date(0).toISOString())).filter((i) => i.title === "Factory control")).toHaveLength(1);
});

test("retiring the control issue hands back its settings and closes it, once", async () => {
  const r = { owner: "Lucaas27", repo: "control-retire" };
  const gh = new FakeGitHub([r]);
  await new Control(gh, r).saveSettings({ maxInFlight: 2, repos: { "Lucaas27/app": { enabled: true, merge: "confident" } } });
  const settings = await new Control(gh, r).retire("moved");
  expect(settings?.maxInFlight).toBe(2);
  expect(settings?.repos["Lucaas27/app"]?.merge).toBe("confident");
  const issue = (await gh.recentIssues(r, new Date(0).toISOString())).find((i) => i.title === "Factory control")!;
  expect(issue.state).toBe("closed");
  expect(await new Control(gh, r).retire("moved")).toBeNull();
});

test("retiring never creates a control issue", async () => {
  const r = { owner: "Lucaas27", repo: "control-none" };
  const gh = new FakeGitHub([r]);
  expect(await new Control(gh, r).retire("moved")).toBeNull();
  expect(await gh.recentIssues(r, new Date(0).toISOString())).toHaveLength(0);
});

test("a lease is refused while someone else holds it, and free once it runs out", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const theirs = { holder: "laptop", until: new Date(now + 60_000).toISOString() };
  expect(leaseFor(theirs, "vps", now)).toBeNull();
  expect(leaseFor(theirs, "laptop", now)?.holder).toBe("laptop");
  expect(leaseFor(theirs, "vps", now + 61_000)?.holder).toBe("vps");
  expect(leaseFor(null, "vps", now)?.until).toBe(new Date(now + 3 * 60_000).toISOString());
});
