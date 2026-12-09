import type { LimitWindow } from "@factory/orchestrator/control";
import { ago } from "@/components/panel/format";
import { level, type PlanView } from "@/lib/limits";
import { cn } from "@/lib/utils";

const resetIn = (iso: string | null, now: number) => {
  if (!iso) return null;
  const mins = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000));
  if (mins < 60) return `resets in ${mins} min`;
  if (mins < 48 * 60) return `resets in ${Math.floor(mins / 60)} h ${mins % 60} min`;
  return `resets ${new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}`;
};

function Meter({ label, w, now }: { label: string; w: LimitWindow | null; now: number }) {
  if (!w) {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <span>{label}</span>
        <span className="text-xs text-muted-foreground">Not reported yet</span>
      </div>
    );
  }
  const l = level(w.usedPct);
  const reset = resetIn(w.resetsAt, now);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums">
          {Math.round(w.usedPct)}% used{l === "full" ? " · limit reached" : l === "high" ? " · nearly full" : ""}
        </span>
      </div>
      <div
        className="h-2 rounded-full bg-muted"
        role="meter"
        aria-label={`${label}: ${Math.round(w.usedPct)}% used`}
        aria-valuenow={Math.round(w.usedPct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn("h-full rounded-full", l === "full" ? "bg-destructive" : l === "high" ? "bg-warning" : "bg-chart-1")}
          style={{ width: `${Math.min(100, Math.max(w.usedPct > 0 ? 1 : 0, w.usedPct))}%` }}
        />
      </div>
      {reset && <span className="text-xs text-muted-foreground">{reset}</span>}
    </div>
  );
}

export function PlanUsage({ title, view, missing, now, lastGood }: { title: string; view: PlanView | null; missing: string; now: number; lastGood?: { at: string; machine: string } | null }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border p-4">
      <h2 className="font-medium">{title}</h2>
      {view ? (
        <>
          <Meter label="5-hour window" w={view.limits.fiveHour} now={now} />
          <Meter label="Weekly" w={view.limits.weekly} now={now} />
          <p className="text-xs text-muted-foreground">
            From {view.machine} ({view.limits.source}), {ago(view.limits.at)}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{missing}</p>
          {lastGood && (
            <p className="text-xs text-muted-foreground">
              Last good reading {ago(lastGood.at, now)}, from {lastGood.machine}
            </p>
          )}
        </>
      )}
    </section>
  );
}
