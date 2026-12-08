import type { Status } from "@factory/shared";
import type { SpendRecord } from "./store";

export type { SpendRecord };

// The Spend page's numbers, worked out from what GitHub already holds: each job's status comment
// (spend per attempt, and per day since the factory started recording it) and the cost the product
// manager notes on each reply. With Supabase, each day's figure per job is also saved, so spend
// stays counted after GitHub stops showing its issue (see spendHistory in store.ts). All figures are API-equivalent USD; on a Claude plan they show how
// hard the factory works the plan, not money billed.

export const SPEND_DAYS = 30;

export type SpendJob = { key: string; repo: string; number: number; title: string; status: Status | null; updatedAt: string };
export type PmCharge = { repo: string; number: number; title: string; at: string; usd: number };

export type SpendRow = { key: string; label: string; usd: number; href?: string };
export type SpendSummary = {
  today: number;
  week: number;
  month: number;
  window: number;
  /** Oldest first, one entry per UTC day in the window, zeros included. */
  days: { day: string; usd: number }[];
  byRepo: SpendRow[];
  byModel: SpendRow[];
  topJobs: SpendRow[];
  ideas: number;
  /** Everything in the saved spend history, when there is one (Supabase). */
  allTime: { usd: number; since: string } | null;
};

const dayOf = (iso: string) => iso.slice(0, 10);

/** A job's spend by day. Jobs from before per-day records put everything on their last update. */
export function jobDays(job: SpendJob): Record<string, number> {
  const s = job.status;
  if (!s) return {};
  const recorded = Object.values(s.spendDays).reduce((a, b) => a + b, 0);
  const total = Object.values(s.spend).reduce((a, u) => a + u.costUsd, 0);
  const days = { ...s.spendDays };
  // Spend from before the factory kept days, or the rounding gap between the two records.
  const rest = total - recorded;
  if (rest > 0.005) {
    // Spent before days were kept: on the last day the job moved before the first recorded day.
    const firstRecorded = Object.keys(s.spendDays).sort()[0];
    const before = firstRecorded ? s.timeline.map((t) => dayOf(t.at)).filter((d) => d < firstRecorded).at(-1) : undefined;
    const d = firstRecorded ? (before ?? firstRecorded) : dayOf(s.updatedAt || job.updatedAt);
    days[d] = (days[d] ?? 0) + rest;
  }
  return days;
}

const sorted = (m: Map<string, SpendRow>) => [...m.values()].filter((r) => r.usd > 0).sort((a, b) => b.usd - a.usd);

const IDEA_PREFIX = "idea:";

/** Each job's and idea's spend per day, as GitHub records it now. */
export function spendRecords(jobs: readonly SpendJob[], pm: readonly PmCharge[]): SpendRecord[] {
  const out: SpendRecord[] = [];
  for (const job of jobs) {
    const label = `${job.repo}#${job.number} ${job.title}`;
    for (const [day, usd] of Object.entries(jobDays(job))) {
      out.push({ day, key: job.key, repo: job.repo, model: job.status?.model ?? "unknown", label, href: `/jobs/${job.repo}/${job.number}`, usd });
    }
  }
  const ideas = new Map<string, SpendRecord>();
  for (const c of pm) {
    const key = `${IDEA_PREFIX}${c.repo}#${c.number}`;
    const day = dayOf(c.at);
    const id = `${key}@${day}`;
    const row = ideas.get(id) ?? { day, key, repo: c.repo, model: "product manager", label: `${c.repo}#${c.number} ${c.title} (idea)`, href: `/ideas/${c.repo}/${c.number}`, usd: 0 };
    row.usd += c.usd;
    ideas.set(id, row);
  }
  return [...out, ...ideas.values()];
}

/** Saved history plus what GitHub shows now; for any job or idea GitHub still shows, its days win. */
export function withHistory(saved: readonly SpendRecord[], fresh: readonly SpendRecord[]): SpendRecord[] {
  const current = new Set(fresh.map((r) => r.key));
  return [...saved.filter((r) => !current.has(r.key)), ...fresh];
}

export function summarize(jobs: readonly SpendJob[], pm: readonly PmCharge[], now = new Date(), windowDays = SPEND_DAYS): SpendSummary {
  return summarizeRecords(spendRecords(jobs, pm), now, windowDays);
}

/** `history` says the records go back further than GitHub's window, so an all-time total means something. */
export function summarizeRecords(records: readonly SpendRecord[], now = new Date(), windowDays = SPEND_DAYS, history = false): SpendSummary {
  const today = dayOf(now.toISOString());
  const dayList = Array.from({ length: windowDays }, (_, i) => dayOf(new Date(now.getTime() - (windowDays - 1 - i) * 86_400_000).toISOString()));
  const first = dayList[0]!;
  const weekStart = dayList[Math.max(0, windowDays - 7)]!;
  const monthStart = `${today.slice(0, 7)}-01`;
  const perDay = new Map(dayList.map((d) => [d, 0]));
  const byRepo = new Map<string, SpendRow>();
  const byModel = new Map<string, SpendRow>();
  const byJob = new Map<string, SpendRow>();
  let month = 0;
  let ideas = 0;
  let total = 0;
  let since: string | null = null;

  for (const r of records) {
    const { day, usd } = r;
    if (usd <= 0 || day > today) continue;
    total += usd;
    if (since === null || day < since) since = day;
    if (day >= monthStart) month += usd;
    if (day < first) continue;
    if (r.key.startsWith(IDEA_PREFIX)) ideas += usd;
    perDay.set(day, (perDay.get(day) ?? 0) + usd);
    const bump = (m: Map<string, SpendRow>, key: string, label: string, href?: string) => {
      const row = m.get(key) ?? { key, label, usd: 0, href };
      row.usd += usd;
      m.set(key, row);
    };
    bump(byRepo, r.repo, r.repo);
    bump(byModel, r.model, r.model);
    bump(byJob, r.key, r.label, r.href ?? undefined);
  }

  const days = dayList.map((day) => ({ day, usd: perDay.get(day) ?? 0 }));
  const sum = (from: string) => days.filter((d) => d.day >= from).reduce((a, d) => a + d.usd, 0);
  return {
    today: sum(today),
    week: sum(weekStart),
    month,
    window: sum(first),
    days,
    byRepo: sorted(byRepo),
    byModel: sorted(byModel),
    topJobs: sorted(byJob).slice(0, 10),
    ideas,
    allTime: history && since ? { usd: total, since } : null,
  };
}

/** Where this month is heading at its current daily rate. */
export function monthForecast(month: number, now = new Date()): number {
  const day = now.getUTCDate();
  const length = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return (month / day) * length;
}
