import { expect, test } from "bun:test";
import { LANES_COOKIE, lanesOf, lanesOn, repoName } from "../lib/lanes";
import type { JobView } from "../lib/inbox";

const job = (repo: string, number: number): JobView => ({
  key: `${repo}#${number}`, repo, number, title: "t", url: "", state: "open", stage: "queued", labels: [], status: null, updatedAt: "", spendUsd: 0, answered: false,
});

test("the lanes switch is on only when its cookie says 1", () => {
  expect(LANES_COOKIE).toBe("factory-lanes");
  expect(lanesOn("1")).toBe(true);
  expect(lanesOn("0")).toBe(false);
  expect(lanesOn(undefined)).toBe(false);
});

test("jobs group into one lane per repository, sorted by name, keeping order inside a lane", () => {
  const lanes = lanesOf([job("Lucaas27/sidequest-app", 3), job("Lucaas27/software-factory", 2), job("Lucaas27/sidequest-app", 1)]);
  expect(lanes.map((l) => l.repo)).toEqual(["Lucaas27/sidequest-app", "Lucaas27/software-factory"]);
  expect(lanes[0]!.jobs.map((j) => j.number)).toEqual([3, 1]);
  expect(lanes[1]!.jobs.map((j) => j.number)).toEqual([2]);
});

test("no jobs means no lanes", () => {
  expect(lanesOf([])).toEqual([]);
});

test("a card shows the repository's short name", () => {
  expect(repoName("Lucaas27/software-factory")).toBe("software-factory");
  expect(repoName("bare")).toBe("bare");
});
