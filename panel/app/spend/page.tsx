import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { formatUsd } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { PlanUsage } from "@/components/panel/plan-usage";
import { config } from "@/lib/config";
import { latestLimits } from "@/lib/limits";
import { heartbeats } from "@/lib/runtime-control";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { monthForecast, SPEND_DAYS, type SpendRow } from "@/lib/spend";
import { loadSpend } from "@/lib/spend-data";
import { byMonth, loadHistory, saveDays } from "@/lib/spend-history";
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
  const [s, settings, beats] = await Promise.all([loadSpend(now), loadSettings(), heartbeats(panelConfig.machines.map((m) => m.name)).catch(() => [])]);
  const plans = latestLimits(beats);
  // Keep the window's daily totals, then read back everything kept (the live days replace stored ones).
  await saveDays(s.days).catch(() => {});
  const history = await loadHistory().catch(() => []);
  const months = byMonth(history);
  const watch = settings.monthlySpendUsd;
  const forecast = monthForecast(s.month, now);
  const monthName = now.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  return (
    <>
      <AutoRefresh seconds={60} />
      <PanelHeader title="Spend" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
          <div className="grid gap-6 md:grid-cols-2">
            <PlanUsage
              title="Claude plan"
              view={plans.claude}
              now={now.getTime()}
              missing="No machine has reported it yet. Machines read it every few minutes with their Claude token, or from the next run."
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Today" value={formatUsd(s.today)} />
            <Tile label="Last 7 days" value={formatUsd(s.week)} />
            <Tile label={`${monthName} so far`} value={formatUsd(s.month)} note={`Heading for ${formatUsd(forecast)} at this rate`} />
            <Tile label={`Last ${SPEND_DAYS} days`} value={formatUsd(s.window)} note={s.ideas > 0 ? `${formatUsd(s.ideas)} of it the product manager` : undefined} />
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
          {months.length > 0 && (
            <section className="flex flex-col gap-2 rounded-2xl border p-4">
              <h2 className="font-medium">By month</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {months.map((m) => (
                  <li key={m.month} className="flex justify-between border-t py-1 first:border-t-0">
                    <span>{new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
                    <span className="tabular-nums">{formatUsd(m.usd)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">Kept in the panel&apos;s database, one total per day, from the first time this page was opened after the move.</p>
            </section>
          )}
          <div className="grid gap-6 md:grid-cols-2">
            <Breakdown title="By repository" rows={s.byRepo} total={s.window} empty="Nothing spent yet." />
            <Breakdown title="By model" rows={s.byModel} total={s.window} empty="Nothing spent yet." />
          </div>
          <Breakdown title="Most expensive jobs and ideas" rows={s.topJobs} total={s.topJobs[0]?.usd ?? 0} empty="Nothing spent yet." />
        </div>
      </div>
      <PanelFooter note={`Last ${SPEND_DAYS} days, UTC · refreshes every minute`} />
    </>
  );
}
