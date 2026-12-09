import type { Stage, Status } from "@factory/shared";
import { stageOutcomes, type OutcomeTone } from "@/lib/stage-outcome";
import { cn } from "@/lib/utils";
import { ago } from "./format";
import { MAIN_PATH, STAGE_META } from "./stages";

const DOT: Partial<Record<Stage, string>> = {
  waiting: "bg-warning ring-warning/20",
  failed: "bg-destructive ring-destructive/20",
  stopped: "bg-muted-foreground ring-muted-foreground/20",
};

const TONE: Record<OutcomeTone, string> = {
  good: "text-success",
  bad: "text-destructive",
  warn: "text-warning",
  wait: "text-warning",
  info: "text-muted-foreground",
  neutral: "text-muted-foreground",
};

/**
 * Every stage the job has reported, newest last, then the main-path stages still ahead. Each entry
 * says what happened in that stage (passed, sent back, asked you, failed, merged) and when.
 */
export function StageTimeline({
  timeline,
  models,
  pausedUntil = null,
}: {
  timeline: Status["timeline"];
  models?: (stage: Stage) => string | null;
  pausedUntil?: string | null;
}) {
  if (timeline.length === 0) return <p className="text-muted-foreground">No stage reported yet.</p>;
  const current = timeline.at(-1)!.stage;
  const at = MAIN_PATH.indexOf(current);
  const ahead = at === -1 ? [] : MAIN_PATH.slice(at + 1);
  const outcomes = stageOutcomes(timeline, pausedUntil);
  const steps = [
    ...timeline.map((t, i) => ({
      key: `${i}`,
      stage: t.stage,
      at: t.at,
      summary: t.summary,
      outcome: outcomes[i]!,
      state: i === timeline.length - 1 ? "now" : "done",
    })),
    ...ahead.map((stage) => ({ key: stage, stage, at: null, summary: "", outcome: null, state: "todo" })),
  ];
  return (
    <ol className="ml-1.5 flex flex-col">
      {steps.map(({ key, stage, at, summary, outcome, state }) => {
        const model = models?.(stage);
        return (
          <li key={key} data-state={state} className="relative pb-3 pl-5 before:absolute before:top-3 before:-bottom-0.5 before:left-[3px] before:w-px before:bg-border last:before:hidden">
            <span
              className={cn(
                "absolute top-1 -left-px size-2.25 rounded-full bg-border",
                state === "done" && "bg-success",
                state === "now" && "bg-primary ring-4 ring-primary/20",
                state === "now" && DOT[stage],
              )}
            />
            <div className="flex justify-between gap-2">
              <b className={cn("font-medium", state === "todo" && "text-faint")}>
                {STAGE_META[stage].label}
                {model && <span className="ms-2 font-mono text-xs font-normal text-faint">{model.replace(/^claude-/, "")}</span>}
              </b>
              {at && <span className="shrink-0 font-mono text-xs text-faint" title={new Date(at).toISOString()}>{ago(at)}</span>}
            </div>
            {outcome ? (
              <p data-tone={outcome.tone} className={cn("mt-0.5 whitespace-pre-wrap", TONE[outcome.tone])}>
                {outcome.text}
              </p>
            ) : (
              <p className="mt-0.5 whitespace-pre-wrap text-faint">{STAGE_META[stage].description}</p>
            )}
            {outcome?.detail && <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{outcome.detail}</p>}
            {outcome && summary && !outcome.text.includes(summary) && <p className="mt-0.5 whitespace-pre-wrap text-faint">{summary}</p>}
          </li>
        );
      })}
    </ol>
  );
}
