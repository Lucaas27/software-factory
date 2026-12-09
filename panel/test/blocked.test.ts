import { describe, expect, test } from "bun:test";
import { FakeGitHub } from "../../orchestrator/src/github/fake";
import { blockedOnly, blockedText, blockersFor, isBlocked } from "../lib/blocked";

const app = { owner: "Lucaas27", repo: "my-app" };
const other = { owner: "Lucaas27", repo: "api" };

describe("blockersFor", () => {
  test("a queued issue shows its open Depends on issues, and a closed one drops off", async () => {
    const gh = new FakeGitHub([app, other]);
    gh.file(app, { title: "one", labels: [] }); // #1
    gh.file(app, { title: "two", labels: [] }); // #2
    const three = gh.file(app, { title: "three", body: "Depends on: #1, #2", labels: ["factory"] }); // #3
    await gh.setIssueState(app, 2, "closed");
    expect(await blockersFor(gh, [three])).toEqual(new Map([["Lucaas27/my-app#3", ["#1"]]]));
  });

  test("GitHub's Blocked by links count, from another repo too", async () => {
    const gh = new FakeGitHub([app, other]);
    gh.file(other, { title: "API", labels: [] }); // api#1
    gh.file(app, { title: "Client", labels: ["factory"] }); // my-app#1
    gh.block(app, 1, { ...other, number: 1 });
    // Read the way the panel does: the REST issue carries openBlockers, which turns on the Blocked by lookup.
    const client = await gh.issue(app, 1);
    expect(await blockersFor(gh, [client])).toEqual(new Map([["Lucaas27/my-app#1", ["Lucaas27/api#1"]]]));
  });

  test("a dependency the factory can't read is shown as blocking, like the claim logic", async () => {
    const gh = new FakeGitHub([app, other]);
    const job = gh.file(app, { title: "x", body: "Depends on: #40", labels: ["factory"] });
    expect(await blockersFor(gh, [job])).toEqual(new Map([["Lucaas27/my-app#1", ["#40 (can't read it)"]]]));
  });

  test("an issue with no open dependencies has no entry", async () => {
    const gh = new FakeGitHub([app, other]);
    const job = gh.file(app, { title: "free", labels: ["factory"] });
    expect((await blockersFor(gh, [job])).size).toBe(0);
  });
});

test("the badge text and the Blocked only filter use the same list", () => {
  const free = { blockedBy: undefined };
  const held = { blockedBy: ["#1", "Lucaas27/api#7"] };
  expect(isBlocked(free)).toBe(false);
  expect(isBlocked(held)).toBe(true);
  expect(blockedText(held)).toBe("Blocked by #1, Lucaas27/api#7");
  expect(blockedOnly([free, held, { blockedBy: [] }])).toEqual([held]);
});
