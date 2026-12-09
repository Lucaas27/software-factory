import { expect, test } from "bun:test";
import { orderJobRows } from "../lib/job-order";

const job = (number: number, stage: string, updatedAt: string) => ({ number, stage, updatedAt }) as never;

test("queued jobs come first, by issue number ascending", () => {
  const rows = orderJobRows([job(12, "queued", "2026-12-09T10:00:00Z"), job(3, "queued", "2026-12-09T09:00:00Z"), job(7, "queued", "2026-12-09T11:00:00Z")]);
  expect(rows.map((j) => j.number)).toEqual([3, 7, 12]);
});

test("other jobs stay newest update first, after the queue", () => {
  const rows = orderJobRows([job(1, "done", "2026-12-09T08:00:00Z"), job(9, "queued", "2026-12-09T07:00:00Z"), job(2, "triage", "2026-12-09T12:00:00Z")]);
  expect(rows.map((j) => j.number)).toEqual([9, 2, 1]);
});
