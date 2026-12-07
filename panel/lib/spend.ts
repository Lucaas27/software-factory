import type { Status } from "@factory/shared";

// The Spend page's numbers, worked out from what GitHub already holds: each job's status comment
// (spend per attempt, and per day since the factory started recording it) and the cost the product
// manager notes on each reply. All figures are API-equivalent USD; on a Claude plan they show how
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

export function summarize(jobs: readonly SpendJob[], pm: readonly PmCharge[], now = new Date(), windowDays = SPEND_DAYS): SpendSummary {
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

  const add = (day: string, usd: number, repo: string, model: string, job: { key: string; label: string; href: string }) => {
    if (usd <= 0 || day > today) return;
    if (day >= monthStart) month += usd;
    if (day < first) return;
    perDay.set(day, (perDay.get(day) ?? 0) + usd);
    const bump = (m: Map<string, SpendRow>, key: string, label: string, href?: string) => {
      const row = m.get(key) ?? { key, label, usd: 0, href };
      row.usd += usd;
      m.set(key, row);
    };
    bump(byRepo, repo, repo);
    bump(byModel, model, model);
    bump(byJob, job.key, job.label, job.href);
  };

  for (const job of jobs) {
    const days = jobDays(job);
    const label = `${job.repo}#${job.number} ${job.title}`;
    for (const [day, usd] of Object.entries(days)) add(day, usd, job.repo, job.status?.model ?? "unknown", { key: job.key, label, href: `/jobs/${job.repo}/${job.number}` });
  }
  for (const c of pm) {
    const day = dayOf(c.at);
    if (day >= first) ideas += c.usd;
    add(day, c.usd, c.repo, "product manager", { key: `idea:${c.repo}#${c.number}`, label: `${c.repo}#${c.number} ${c.title} (idea)`, href: `/ideas/${c.repo}/${c.number}` });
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
  };
}

/** Where this month is heading at its current daily rate. */
export function monthForecast(month: number, now = new Date()): number {
  const day = now.getUTCDate();
  const length = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return (month / day) * length;
}
