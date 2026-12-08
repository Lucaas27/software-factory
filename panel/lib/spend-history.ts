import { historyKv, usingSupabase } from "./store";

// The Spend page only reads the last 30 days from GitHub. Each day's total is also kept as a row
// in the panel's Supabase table, so the page can show longer history. Recent days are rewritten
// on each view (late reports change them); days older than the window are never touched.

const PREFIX = "spend:day:";

export type DayTotal = { day: string; usd: number };

export async function saveDays(days: readonly DayTotal[]): Promise<void> {
  if (!usingSupabase()) return;
  await historyKv.putMany(days.map((d) => ({ key: `${PREFIX}${d.day}`, value: { usd: d.usd } })));
}

export async function loadHistory(): Promise<DayTotal[]> {
  if (!usingSupabase()) return [];
  const rows = await historyKv.list(PREFIX);
  return rows.flatMap((r) => {
    const usd = (r.value as { usd?: unknown } | null)?.usd;
    return typeof usd === "number" ? [{ day: r.key.slice(PREFIX.length), usd }] : [];
  });
}

/** Totals per UTC month, newest first, from daily totals. */
export function byMonth(days: readonly DayTotal[]): { month: string; usd: number }[] {
  const m = new Map<string, number>();
  for (const d of days) m.set(d.day.slice(0, 7), (m.get(d.day.slice(0, 7)) ?? 0) + d.usd);
  return [...m].map(([month, usd]) => ({ month, usd })).sort((a, b) => b.month.localeCompare(a.month));
}
