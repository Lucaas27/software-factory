import { CloudIcon, MonitorIcon } from "lucide-react";
import Link from "next/link";
import { decisionOf, isPrioritised, reworks, STAGES, tagLabelsOf, VERDICT_TEXT, type Stage } from "@factory/shared";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { JobView } from "@/lib/inbox";
import { cn } from "@/lib/utils";
import { ago, formatUsd } from "./format";
import { CLEARABLE } from "@/lib/board-clear";
import { columnItems, orderJobRows } from "@/lib/job-order";
import { issueExcerpt } from "@/lib/issue-text";
import { ClearColumn } from "./clear-column";
import { ModelChip } from "./model-chip";
import { cardModel } from "@/lib/job-model";
import { STAGE_META } from "./stages";
import { repoName } from "@/lib/lanes";
import { blockedText, isBlocked } from "@/lib/blocked";

const isClearable = (stage: Stage): stage is (typeof CLEARABLE)[number] => (CLEARABLE as readonly string[]).includes(stage);

export const jobHref = (j: JobView) => `/jobs/${j.repo}/${j.number}`;
const WORKING: readonly Stage[] = ["triage", "investigating", "implementing", "verifying"];

/** What the agent last said it was doing, else what the stage is for. */
export const doingLine = (j: JobView) => j.status?.timeline.at(-1)?.summary || STAGE_META[j.stage].description;

/** The model a job runs on: its current stage's, or the last agent stage's once it has left the agent stages. */
export const currentModel = (j: JobView) => cardModel({ stage: j.stage, status: j.status });

export function StageDot({ stage, className }: { stage: Stage; className?: string }) {
  return <span className={cn("size-2 shrink-0 rounded-full", STAGE_META[stage].dot, className)} />;
}

function StageCard({ job }: { job: JobView }) {
  const s = job.status;
  const working = WORKING.includes(job.stage) && job.state === "open";
  return (
    <div data-card={job.key} className="relative flex flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-left text-sm transition-colors hover:border-input">
      <Link href={jobHref(job)} prefetch={false} aria-label={`Open ${job.repo}#${job.number}`} className="absolute inset-0 rounded-lg" />
      <div className="line-clamp-2 font-medium leading-snug text-pretty">{job.title}</div>
      {job.body !== undefined && issueExcerpt(job.body) && <p className="line-clamp-2 text-xs text-muted-foreground">{issueExcerpt(job.body)}</p>}
      {job.stage === "waiting" && s?.question ? (
        <p className="line-clamp-2 text-xs text-warning">{s.question}</p>
      ) : (
        <p className="line-clamp-2 text-xs text-muted-foreground">{doingLine(job)}</p>
      )}
      {isBlocked(job) && (
        <p data-blocked className="line-clamp-1 w-fit rounded bg-warning/15 px-1.5 py-0.5 text-xs text-warning" title="Waits until these issues close. The orchestrator won't claim it before then.">
          {blockedText(job)}
        </p>
      )}
      {job.stage === "pr" && s?.assessment && (
        <p className={cn("line-clamp-1 text-xs", s.assessment.confident ? "text-success" : "text-warning")}>
          {VERDICT_TEXT[decisionOf(s.assessment).verdict]}
        </p>
      )}
      {job.stage === "queued" && isPrioritised(job.labels) && (
        <span className="w-fit rounded-md bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">Prioritised</span>
      )}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {working && <Spinner className="size-2.5 shrink-0" aria-label="Working" />}
        <span className="shrink-0 font-mono">#{job.number}</span>
        <span className="min-w-0 truncate" title={job.repo}>
          {repoName(job.repo)}
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {s && s.attempt > 1 && <span>attempt {s.attempt}</span>}
          {s && reworks(s) > 0 && <span title="Times verifying sent the job back to implementing">↺ {reworks(s)}</span>}
          <span className="font-mono" title="Spend, API-equivalent">
            {formatUsd(job.spendUsd)}
          </span>
          {s && (s.executor === "box" ? <CloudIcon className="size-3.5" aria-label="Upstash Box" /> : <MonitorIcon className="size-3.5" aria-label={`On ${s.orchestrator}`} />)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <ModelChip model={currentModel(job)} />
        {tagLabelsOf(job.labels).map((tag) => (
          <span key={tag} className="rounded bg-muted px-1 font-mono text-[11px] text-muted-foreground">
            {tag}
          </span>
        ))}
        {s && s.tagNotes.length > 0 && (
          <span data-tag-notes className="rounded bg-warning/15 px-1 text-[11px] text-warning" title={s.tagNotes.join(" ")}>
            Tag ignored
          </span>
        )}
      </div>
    </div>
  );
}

/** One column per stage, each saying what the factory does there. */
export function Board({ jobs }: { jobs: readonly JobView[] }) {
  const columns = STAGES.filter((stage) => !["failed", "stopped"].includes(stage) || jobs.some((j) => j.stage === stage));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 divide-x overflow-x-auto overflow-y-hidden">
      {columns.map((stage) => {
        const items = columnItems(jobs, stage);
        return (
          <section key={stage} data-stage={stage} aria-label={STAGE_META[stage].label} className="flex h-full w-72 shrink-0 flex-col last:border-e">
            <div className="flex shrink-0 flex-col gap-0.5 border-b bg-muted/72 px-3 py-2">
              <div className="flex items-center gap-2 font-medium">
                <StageDot stage={stage} />
                {STAGE_META[stage].label}
                <span className="text-xs text-muted-foreground tabular-nums">{items.length}</span>
                {isClearable(stage) && <ClearColumn column={stage} label={STAGE_META[stage].label} count={items.length} />}
              </div>
              <Tooltip>
                <TooltipTrigger render={<p className="line-clamp-2 h-8 text-xs leading-4 text-muted-foreground" />}>{STAGE_META[stage].description}</TooltipTrigger>
                <TooltipPopup side="bottom">{STAGE_META[stage].description}</TooltipPopup>
              </Tooltip>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-y-contain p-2">
              {items.length === 0 && <p className="px-1 text-xs text-faint">None</p>}
              {items.map((job) => (
                <StageCard key={job.key} job={job} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The same jobs as rows, newest first. */
export function JobList({ jobs }: { jobs: readonly JobView[] }) {
  const rows = orderJobRows(jobs);
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="sticky top-0 z-10 flex h-8 items-center gap-3 border-b bg-muted/72 ps-4 pe-4 text-xs text-muted-foreground backdrop-blur md:ps-5">
        <span className="w-2" />
        <span className="hidden w-14 shrink-0 @lg:block">Issue</span>
        <span className="min-w-0 flex-1">Title</span>
        <span className="hidden w-36 shrink-0 @2xl:block">Stage</span>
        <span className="hidden w-72 shrink-0 @4xl:block">Doing</span>
        <span className="hidden w-40 shrink-0 @3xl:block">Model</span>
        <span className="hidden w-14 shrink-0 text-right @3xl:block">Spend</span>
        <span className="hidden w-16 shrink-0 text-right @md:block">Updated</span>
      </div>
      <ul className="divide-y">
        {rows.map((j) => (
          <li key={j.key}>
            <Link href={jobHref(j)} prefetch={false} className="flex h-10 items-center gap-3 ps-4 pe-4 hover:bg-accent/50 md:ps-5">
              <StageDot stage={j.stage} />
              <span className="hidden w-14 shrink-0 truncate font-mono text-xs text-muted-foreground @lg:block">#{j.number}</span>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate">{j.title}</span>
                <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground" title={j.repo}>
                  {repoName(j.repo)}
                </span>
              </span>
              <span className="hidden w-36 shrink-0 truncate text-xs @2xl:block">{STAGE_META[j.stage].label}</span>
              <span className={cn("hidden w-72 shrink-0 truncate text-xs @4xl:block", isBlocked(j) ? "text-warning" : "text-muted-foreground")}>
                {isBlocked(j) ? blockedText(j) : j.stage === "waiting" && j.status?.question ? j.status.question : doingLine(j)}
              </span>
              <span className="hidden w-40 shrink-0 @3xl:block">
                <ModelChip model={currentModel(j)} />
              </span>
              <span className="hidden w-14 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums @3xl:block">{formatUsd(j.spendUsd)}</span>
              <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums @md:block">{ago(j.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: string }) {
  return (
    <div className="bg-background px-5 py-3.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-xl font-semibold tabular-nums", tone)}>{value}</div>
      <div className="text-xs text-faint">{note}</div>
    </div>
  );
}

export function StatsStrip({ jobs, needsYou, maxInFlight }: { jobs: readonly JobView[]; needsYou: number; maxInFlight: number | null }) {
  const working = jobs.filter((j) => j.state === "open" && WORKING.includes(j.stage)).length;
  const queued = jobs.filter((j) => j.state === "open" && j.stage === "queued").length;
  const prs = jobs.filter((j) => j.state === "open" && j.stage === "pr").length;
  const done = jobs.filter((j) => j.stage === "done").length;
  const spend = jobs.reduce((sum, j) => sum + j.spendUsd, 0);
  return (
    <section className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-3 lg:grid-cols-5">
      <Stat label="Working" value={String(working)} note={maxInFlight ? `of ${maxInFlight} at once · ${queued} queued` : `${queued} queued`} tone={working ? "text-primary" : undefined} />
      <Stat label="Needs you" value={String(needsYou)} note="questions, reviews, failures" tone={needsYou ? "text-warning" : undefined} />
      <Stat label="Pull requests" value={String(prs)} note="open, waiting on CI or you" />
      <Stat label="Done" value={String(done)} note="last 30 days" />
      <Stat label="Spend" value={formatUsd(spend)} note="last 30 days, API-equivalent" />
    </section>
  );
}
