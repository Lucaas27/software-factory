import { expect, test } from "bun:test";
import { byMonth } from "../lib/spend-history";

test("daily totals add up per month, newest month first", () => {
  expect(byMonth([{ day: "2026-11-30", usd: 1.5 }, { day: "2026-12-01", usd: 2 }, { day: "2026-12-02", usd: 0.5 }])).toEqual([
    { month: "2026-12", usd: 2.5 },
    { month: "2026-11", usd: 1.5 },
  ]);
});
