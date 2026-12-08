import { expect, test } from "bun:test";
import { statusSchema } from "@factory/shared";
import { jobDays, monthForecast, spendRecords, summarize, summarizeRecords, withHistory, type SpendJob, type SpendRecord } from "../lib/spend";

const now = new Date("2026-12-07T12:00:00Z");
const usage = (costUsd: number) => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd });
const job = (n: number, repo: string, model: string, spend: Record<string, number>, spendDays: Record<string, number>, updatedAt = "2026-12-07T10:00:00Z"): SpendJob => ({
  key: `${repo}#${n}`,
  repo,
  number: n,
  title: `Job ${n}`,
  updatedAt,
  status: statusSchema.parse({
    version: 1,
    attempt: 1,
    branch: null,
    harness: "claude",
    model,
    executor: "local",
    orchestrator: "mac",
    updatedAt,
    spend: Object.fromEntries(Object.entries(spend).map(([k, v]) => [k, usage(v)])),
    spendDays,
  }),
});

test("spend from before per-day records lands on the job's last update", () => {
  expect(jobDays(job(1, "a/b", "m", { "1": 3 }, {}, "2026-12-01T09:00:00Z"))).toEqual({ "2026-12-01": 3 });
  // Recorded days only cover part of it: the rest goes on the first recorded day when the timeline says nothing earlier.
  expect(jobDays(job(1, "a/b", "m", { "1": 3, "2": 2 }, { "2026-12-06": 2, "2026-12-07": 1 }))).toEqual({ "2026-12-06": 4, "2026-12-07": 1 });
});

test("older spend on a job that kept running lands when it last moved before the records start", () => {
  const j = job(1, "a/b", "m", { "1": 5 }, { "2026-12-07": 1 });
  j.status!.timeline = [{ stage: "queued", at: "2026-12-02T09:00:00Z", summary: "" }, { stage: "triage", at: "2026-12-03T09:00:00Z", summary: "" }];
  expect(jobDays(j)).toEqual({ "2026-12-03": 4, "2026-12-07": 1 });
});

test("totals, days, repos, models and the costliest work", () => {
  const s = summarize(
    [
      job(1, "me/shop", "claude-sonnet-5-5", { "1": 5 }, { "2026-12-07": 2, "2026-12-03": 3 }),
      job(2, "me/blog", "claude-haiku-5-5", { "1": 1 }, { "2026-11-20": 1 }),
      job(3, "me/shop", "claude-haiku-5-5", { "1": 4 }, { "2026-10-01": 4 }),
    ],
    [{ repo: "me/shop", number: 9, title: "Export", at: "2026-12-07T08:00:00Z", usd: 0.5 }],
    now,
  );
  expect(s.days).toHaveLength(30);
  expect(s.days.at(-1)).toEqual({ day: "2026-12-07", usd: 2.5 });
  expect([s.today, s.week, s.month, s.window, s.ideas]).toEqual([2.5, 5.5, 5.5, 6.5, 0.5]);
  expect(s.byRepo.map((r) => [r.key, r.usd])).toEqual([["me/shop", 5.5], ["me/blog", 1]]);
  expect(s.byModel.map((r) => r.key)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5", "product manager"]);
  expect(s.topJobs[0]).toMatchObject({ key: "me/shop#1", usd: 5, href: "/jobs/me/shop/1" });
  expect(s.topJobs.at(-1)).toMatchObject({ href: "/ideas/me/shop/9" });
});

test("the month's forecast follows its daily rate", () => {
  expect(monthForecast(7, now)).toBeCloseTo(31);
});

test("saved history keeps counting work GitHub no longer shows, while GitHub's own figures win", () => {
  const fresh = spendRecords([job(1, "me/shop", "m", { "1": 3 }, { "2026-12-06": 1, "2026-12-07": 2 })], [{ repo: "me/shop", number: 9, title: "Export", at: "2026-12-07T08:00:00Z", usd: 0.5 }, { repo: "me/shop", number: 9, title: "Export", at: "2026-12-07T09:00:00Z", usd: 0.25 }]);
  expect(fresh.find((r) => r.key === "idea:me/shop#9")).toMatchObject({ day: "2026-12-07", usd: 0.75, model: "product manager" });
  const saved: SpendRecord[] = [
    { day: "2026-12-05", key: "me/shop#1", repo: "me/shop", model: "m", label: "old", href: null, usd: 9 }, // stale: GitHub still shows #1
    { day: "2026-12-04", key: "gone/repo#2", repo: "gone/repo", model: "m", label: "gone/repo#2 Gone", href: "/jobs/gone/repo/2", usd: 4 },
    { day: "2025-06-01", key: "gone/repo#3", repo: "gone/repo", model: "m", label: "gone/repo#3 Old", href: null, usd: 10 },
  ];
  const merged = withHistory(saved, fresh);
  expect(merged.map((r) => [r.key, r.day])).not.toContainEqual(["me/shop#1", "2026-12-05"]);
  const s = summarizeRecords(merged, now, 30, true);
  expect([s.today, s.week, s.window, s.ideas]).toEqual([2.75, 7.75, 7.75, 0.75]);
  expect(s.byRepo.map((r) => r.key)).toEqual(["gone/repo", "me/shop"]);
  expect(s.allTime).toEqual({ usd: 17.75, since: "2025-06-01" });
  expect(summarizeRecords(merged, now).allTime).toBeNull();
});
