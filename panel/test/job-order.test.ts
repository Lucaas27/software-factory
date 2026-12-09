import { expect, test } from "bun:test";
import { columnItems, orderJobRows } from "../lib/job-order";

const job = (number: number, stage: string, updatedAt: string) => ({ number, stage, updatedAt, labels: [] }) as never;

test("queued jobs come first, by issue number ascending", () => {
  const rows = orderJobRows([job(12, "queued", "2026-12-09T10:00:00Z"), job(3, "queued", "2026-12-09T09:00:00Z"), job(7, "queued", "2026-12-09T11:00:00Z")]);
  expect(rows.map((j) => j.number)).toEqual([3, 7, 12]);
});

test("other jobs stay newest update first, after the queue", () => {
  const rows = orderJobRows([job(1, "done", "2026-12-09T08:00:00Z"), job(9, "queued", "2026-12-09T07:00:00Z"), job(2, "triage", "2026-12-09T12:00:00Z")]);
  expect(rows.map((j) => j.number)).toEqual([9, 2, 1]);
});

test("the queued column is in issue-number order; other columns keep their order", () => {
  const jobs = [job(12, "queued", "2026-12-09T10:00:00Z"), job(3, "queued", "2026-12-09T09:00:00Z"), job(8, "triage", "2026-12-09T12:00:00Z"), job(5, "triage", "2026-12-09T11:00:00Z")] as never[];
  expect(columnItems(jobs, "queued").map((j) => j.number)).toEqual([3, 12]);
  expect(columnItems(jobs, "triage").map((j) => j.number)).toEqual([8, 5]);
});

test("a prioritised queued job is claimed first, then by issue number", () => {
  const job2 = (number: number, labels: string[]) => ({ number, stage: "queued", updatedAt: "2026-12-09T10:00:00Z", labels }) as never;
  const rows = orderJobRows([job2(3, []), job2(9, ["factory:prioritise"]), job2(1, []), job2(4, ["factory:prioritise"])]);
  expect(rows.map((j) => j.number)).toEqual([4, 9, 1, 3]);
  const column = columnItems([job2(3, []), job2(9, ["factory:prioritise"])] as never[], "queued");
  expect(column.map((j) => j.number)).toEqual([9, 3]);
});
