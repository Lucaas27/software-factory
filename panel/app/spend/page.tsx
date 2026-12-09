import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { RefreshPlans } from "@/components/refresh-plans";
import { formatUsd } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { PlanUsage } from "@/components/panel/plan-usage";
import { config } from "@/lib/config";
import { latestLimits, planNotes } from "@/lib/limits";
import { heartbeats, lastClaudeReading } from "@/lib/runtime-control";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { monthForecast, SPEND_DAYS, type SpendRow } from "@/lib/spend";
import { loadSpend } from "@/lib/spend-data";
import { supabaseUsage, type SupabaseUsage } from "@/lib/store";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-semibold text-2xl tabular-nums">{value}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

const MB = 1024 * 1024;
// Supabase's Free plan: 500 MB of database and 1 GB of file storage.
const FREE_DB_BYTES = 500 * MB;
const FREE_STORAGE_BYTES = 1024 * MB;

const size = (bytes: number) => (bytes >= 1024 * MB ? `${(bytes / (1024 * MB)).toFixed(2)} GB` : `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`);

function Meter({ label, used, limit, note }: { label: string; used: number; limit: number; note?: string }) {
  const pct = (used / limit) * 100;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className={cn("tabular-nums", pct >= 80 ? "text-warning-foreground" : "text-muted-foreground")}>
          {size(used)} of {size(limit)} · {pct < 1 ? "<1" : Math.round(pct)}%
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-muted" role="img" aria-label={`${label}: ${Math.round(pct)}% of the free plan used`}>
        <div className={cn("h-full rounded-full", pct >= 80 ? "bg-warning" : "bg-chart-1")} style={{ width: `${Math.min(100, Math.max(pct, 1))}%` }} />
      </div>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

/** How much of Supabase's free plan the factory's database and job files use. */
function SupabaseLine({ usage }: { usage: SupabaseUsage }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border p-4">
      <h2 className="font-medium">Supabase free plan</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <Meter label="Database" used={usage.dbBytes} limit={FREE_DB_BYTES} note="Settings, spend history and live state." />
        <Meter label="Job files" used={usage.storageBytes} limit={FREE_STORAGE_BYTES} note={`${usage.files} screenshots, each kept 30 days.`} />
      </div>
      <p className="text-xs text-muted-foreground">Data sent out (5 GB a month on the free plan) shows only in Supabase&apos;s own dashboard.</p>
    </section>
  );
}

/** One bar per day, one hue; hover or focus a bar for its exact figure. */
function DailyBars({ days }: { days: { day: string; usd: number }[] }) {
  const max = Math.max(...days.map((d) => d.usd), 0.01);
  return (
    <figure className="flex flex-col gap-2">
      <div className="relative flex h-40 items-end gap-0.5 border-b" role="img" aria-label={`Spend per day over the last ${days.length} days; the table below lists every day.`}>
        <span className="pointer-events-none absolute top-0 left-0 text-xs text-muted-foreground tabular-nums">{formatUsd(max)}</span>
        {days.map((d) => (
          <div key={d.day} tabIndex={0} className="group relative flex h-full flex-1 items-end outline-none" aria-label={`${shortDay(d.day)}: ${formatUsd(d.usd)}`}>
            <div className={cn("w-full rounded-t-[4px] bg-chart-1 transition-opacity group-hover:opacity-80", d.usd === 0 && "bg-transparent")} style={{ height: `${(d.usd / max) * 100}%`, minHeight: d.usd > 0 ? 2 : 0 }} />
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-popover-foreground text-xs shadow-sm group-hover:block group-focus:block">
              {shortDay(d.day)} · <span className="tabular-nums">{formatUsd(d.usd)}</span>
            </div>
          </div>
        ))}
      </div>
      <figcaption className="flex justify-between text-xs text-muted-foreground">
        <span>{shortDay(days[0]!.day)}</span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}

function Breakdown({ title, rows, total, empty }: { title: string; rows: SpendRow[]; total: number; empty: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl border p-4">
      <h2 className="font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-col gap-1">
              <div className="flex items-baseline gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {r.href ? (
                    <Link href={r.href} className="hover:underline" prefetch={false}>
                      {r.label}
                    </Link>
                  ) : (
                    r.label
                  )}
                </span>
                <span className="tabular-nums">{formatUsd(r.usd)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted">
                <div className="h-full rounded-full bg-chart-1" style={{ width: `${Math.max(1, (r.usd / Math.max(total, 0.01)) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function Spend() {
  await requireOwner();
  const now = new Date();
  const panelConfig = await config();
  const [s, settings, beats, sb] = await Promise.all([loadSpend(now), loadSettings(), heartbeats(panelConfig.machines.map((m) => m.name)).catch(() => []), supabaseUsage().catch(() => null)]);
  const plans = latestLimits(beats);
  const claudeLastGood = plans.claude ? null : await lastClaudeReading().catch(() => null);
  const notes = planNotes(beats);
  const watch = settings.monthlySpendUsd;
  const forecast = monthForecast(s.month, now);
  const monthName = now.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  return (
    <>
      <AutoRefresh seconds={60} />
      <PanelHeader title="Spend" actions={<RefreshPlans newest={[plans.claude?.limits.at, plans.codex?.limits.at].filter(Boolean).sort().at(-1) ?? ""} />} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
          <div className="grid gap-6 md:grid-cols-2">
            <PlanUsage
              title="Claude plan"
              view={plans.claude}
              now={now.getTime()}
              lastGood={claudeLastGood}
              missing={notes.claude ?? "No machine has reported it yet. Machines read it every few minutes with their Claude token, or from the next run."}
            />
            <PlanUsage
              title="Codex plan"
              view={plans.codex}
              now={now.getTime()}
              missing="No machine has reported it yet. Machines read it from the Codex CLI's session logs, so it shows once Codex has run on one."
            />
          </div>
          <p className="text-sm text-muted-foreground">
            The plan meters above are Claude&apos;s and Codex&apos;s own figures, as of the time shown. The dollar figures below are estimates: what jobs and the product manager would have cost at Anthropic&apos;s list API prices, as Claude Code reports them. On a Claude plan nothing is billed per token; they show how hard the factory works your plan, so a runaway job stands out.
          </p>
          <div className={cn("grid grid-cols-2 gap-3", s.allTime ? "md:grid-cols-5" : "md:grid-cols-4")}>
            <Tile label="Today" value={formatUsd(s.today)} />
            <Tile label="Last 7 days" value={formatUsd(s.week)} />
            <Tile label={`${monthName} so far`} value={formatUsd(s.month)} note={`Heading for ${formatUsd(forecast)} at this rate`} />
            <Tile label={`Last ${SPEND_DAYS} days`} value={formatUsd(s.window)} note={s.ideas > 0 ? `${formatUsd(s.ideas)} of it the product manager` : undefined} />
            {s.allTime && <Tile label="All time" value={formatUsd(s.allTime.usd)} note={`Since ${shortDay(s.allTime.since)}`} />}
          </div>
          {watch && (
            <section className="flex flex-col gap-2 rounded-2xl border p-4">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <h2 className="font-medium">
                  {monthName} against {formatUsd(watch)}
                </h2>
                <span className={cn("tabular-nums", forecast > watch ? "text-warning-foreground" : "text-muted-foreground")}>
                  {Math.round((s.month / watch) * 100)}% used{forecast > watch ? `, heading for ${Math.round((forecast / watch) * 100)}%` : ""}
                </span>
              </div>
              <div className="relative h-2 rounded-full bg-muted">
                <div className={cn("h-full rounded-full", s.month > watch ? "bg-warning" : "bg-chart-1")} style={{ width: `${Math.min(100, (s.month / watch) * 100)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">Change this in Settings. Passing it stops nothing; each job still has its own spend limit.</p>
            </section>
          )}
          <section className="flex flex-col gap-3 rounded-2xl border p-4">
            <h2 className="font-medium">Per day</h2>
            <DailyBars days={s.days} />
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">Show as a table</summary>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 font-normal">Day</th>
                    <th className="py-1 text-right font-normal">Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {[...s.days].reverse().map((d) => (
                    <tr key={d.day} className="border-t">
                      <td className="py-1">{shortDay(d.day)}</td>
                      <td className="py-1 text-right tabular-nums">{formatUsd(d.usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>
          <div className="grid gap-6 md:grid-cols-2">
            <Breakdown title="By repository" rows={s.byRepo} total={s.window} empty="Nothing spent yet." />
            <Breakdown title="By model" rows={s.byModel} total={s.window} empty="Nothing spent yet." />
          </div>
          <Breakdown title="Most expensive jobs and ideas" rows={s.topJobs} total={s.topJobs[0]?.usd ?? 0} empty="Nothing spent yet." />
          {sb && <SupabaseLine usage={sb} />}
        </div>
      </div>
      <PanelFooter note={`Last ${SPEND_DAYS} days, UTC · refreshes every minute`} />
    </>
  );
}
