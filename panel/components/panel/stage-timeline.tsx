import type { Stage, Status } from "@factory/shared";
import { cn } from "@/lib/utils";
import { ago } from "./format";
import { MAIN_PATH, STAGE_META } from "./stages";

const DOT: Partial<Record<Stage, string>> = {
  waiting: "bg-warning ring-warning/20",
  failed: "bg-destructive ring-destructive/20",
  stopped: "bg-muted-foreground ring-muted-foreground/20",
};

/** Every stage the job has reported, newest last, then the main-path stages still ahead. */
export function StageTimeline({ timeline, models }: { timeline: Status["timeline"]; models?: (stage: Stage) => string | null }) {
  if (timeline.length === 0) return <p className="text-muted-foreground">No stage reported yet.</p>;
  const current = timeline.at(-1)!.stage;
  const at = MAIN_PATH.indexOf(current);
  const ahead = at === -1 ? [] : MAIN_PATH.slice(at + 1);
  const steps = [
    ...timeline.map((t, i) => ({ key: `${i}`, stage: t.stage, at: t.at as string | null, summary: t.summary, state: i === timeline.length - 1 ? "now" : "done" })),
    ...ahead.map((stage) => ({ key: stage, stage, at: null, summary: "", state: "todo" })),
  ];
  return (
    <ol className="ml-1.5 flex flex-col">
      {steps.map(({ key, stage, at, summary, state }) => {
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
              {at && <span className="shrink-0 font-mono text-xs text-faint">{ago(at)}</span>}
            </div>
            <p className={cn("mt-0.5 whitespace-pre-wrap", state === "todo" ? "text-faint" : "text-muted-foreground")}>{summary || STAGE_META[stage].description}</p>
          </li>
        );
      })}
    </ol>
  );
}
