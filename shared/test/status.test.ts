import { expect, test } from "bun:test";
import { checksResult, parseStatus, renderStatus, statusSchema } from "../src/status";

const base = statusSchema.parse({
  version: 1,
  attempt: 1,
  branch: "feat/1-x",
  harness: "claude",
  model: "claude-opus-5-5",
  executor: "box",
  orchestrator: "mac",
  timeline: [{ stage: "triage", at: "2026-12-07T14:00:00Z", summary: "Reading the issue" }],
  updatedAt: "2026-12-07T14:00:00Z",
});

test("round trips through a comment body", () => {
  const body = renderStatus(base);
  expect(body).toContain("Stage: **triage**");
  expect(parseStatus(body)).toEqual(base);
});

test("an edited or foreign comment reads as no status", () => {
  expect(parseStatus("hello")).toBeNull();
  expect(parseStatus("<!-- software-factory:status\n{broken\n-->")).toBeNull();
});

test("a huge timeline is trimmed to fit", () => {
  const timeline = Array.from({ length: 5000 }, (_, i) => ({ stage: "implementing" as const, at: `t${i}`, summary: "x".repeat(100) }));
  const body = renderStatus({ ...base, timeline });
  expect(body.length).toBeLessThanOrEqual(65_536);
  expect(parseStatus(body)!.timeline.at(-1)!.at).toBe("t4999");
});

const withShots = (screenshots: { url: string; caption: string }[]) =>
  statusSchema.parse({
    ...base,
    assessment: { recommendation: "merge", confident: true, interpretation: "x", screenshots },
  });

test("screenshots show in the issue: repo copies as images, panel copies as captions only", () => {
  const body = renderStatus(
    withShots([
      { url: "https://github.com/Lucaas27/app/blob/factory-screenshots/issue-3/a1/abc-1-feed.png?raw=true", caption: "Feed [390]" },
      { url: "sb:Lucaas27/app/3/a1/screenshots/abc-2-detail.png", caption: "Detail" },
    ]),
  );
  expect(body).toContain("**Screenshots**");
  expect(body).toContain("![Feed 390](https://github.com/Lucaas27/app/blob/factory-screenshots/issue-3/a1/abc-1-feed.png?raw=true)");
  expect(body).toContain("- Detail (kept in the panel for 30 days)");
  expect(body).not.toContain("/jobs/");
  expect(body.split("<!-- software-factory:status")[0]).not.toContain("sb:");
  expect(parseStatus(body)).toEqual(withShots([
    { url: "https://github.com/Lucaas27/app/blob/factory-screenshots/issue-3/a1/abc-1-feed.png?raw=true", caption: "Feed [390]" },
    { url: "sb:Lucaas27/app/3/a1/screenshots/abc-2-detail.png", caption: "Detail" },
  ]));
});

test("no screenshots, no section; a panel copy says where it is kept", () => {
  expect(renderStatus(base)).not.toContain("Screenshots");
  const body = renderStatus(withShots([{ url: "sb:a/b/1/a1/screenshots/x.png", caption: "X" }]));
  expect(body).toContain("- X (kept in the panel for 30 days)");
});

test("checksResult names the checks that ran and the ones that failed", () => {
  const sha = "a".repeat(40);
  expect(checksResult(null)).toBe("");
  expect(checksResult({ sha, passed: true, checks: [{ name: "lint", exitCode: 0 }, { name: "test", exitCode: 0 }] })).toBe("Checks passed: lint, test");
  expect(checksResult({ sha, passed: true, checks: [{ name: "test", command: "bun test", exitCode: 0 }] })).toBe("Checks passed: test (bun test)");
  expect(checksResult({ sha, passed: false, checks: [{ name: "lint", exitCode: 0 }, { name: "test", exitCode: 1 }] })).toBe("Checks failed: test");
});
