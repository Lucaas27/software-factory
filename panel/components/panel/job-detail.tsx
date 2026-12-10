import { ArrowLeftIcon, ExternalLinkIcon, PlayIcon } from "lucide-react";
import { shotSrc } from "@/lib/screenshots";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ACTION_LABELS, FINAL_STAGES, isPrioritised, modelFor, pinnedMachine, tagLabelsOf, type Stage } from "@factory/shared";
import { answer, approveMerge, dismiss, prioritise, requestChanges, retry, retryAnyway, startNow, stop, unprioritise } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { currentModel, StageDot } from "@/components/panel/board";
import { formatUsd } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { MergeDecision } from "@/components/panel/merge-decision";
import { LiveOutput } from "@/components/panel/live-output";
import { ModelChip } from "@/components/panel/model-chip";
import { TagForm } from "./tag-form";
import { StageTimeline } from "@/components/panel/stage-timeline";
import { STAGE_META } from "@/components/panel/stages";
import { SubmitButton } from "@/components/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { config } from "@/lib/config";
import { CLAIMER_ONLINE_MS } from "@/lib/claimer";
import { isLive, loadJob } from "@/lib/jobs";
import { heartbeats } from "@/lib/runtime-control";
import { MachineForm, type MachineChoice } from "./machine-form";
import { activityChannel, realtimeFor } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { keyLabels } from "@/lib/issue-text";

function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-2.5 px-4.5 py-3.5", className)}>
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Callout({ tone, title, children }: { tone: "warning" | "success" | "destructive" | "muted"; title: string; children: React.ReactNode }) {
  const box = { warning: "border-warning/40 bg-warning/10", success: "border-success/40 bg-success/10", destructive: "border-destructive/40 bg-destructive/10", muted: "border-border bg-muted/40" }[tone];
  const head = { warning: "text-warning", success: "text-success", destructive: "text-destructive", muted: "text-foreground" }[tone];
  return (
    <div className={cn("mx-4.5 mb-3.5 flex flex-col gap-2 rounded-lg border px-3 py-2.5", box)}>
      <div className={cn("text-xs font-semibold", head)}>{title}</div>
      {children}
    </div>
  );
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4 py-1.5">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right">{children}</dd>
  </div>
);

/** A job's full view. The job page shows it on its own; the board's popup shows it inside a dialog (`popup`). */
export async function JobDetail({ owner, repo, number, popup = false }: { owner: string; repo: string; number: string; popup?: boolean }) {
  const p = { owner, repo, number };
  const [job, cfg] = await Promise.all([loadJob({ owner: p.owner, repo: p.repo }, Number(p.number)).catch(() => null), config()]);
  if (!job) notFound();
  const s = job.status;
  // Where the job can be sent: every joined machine, with whether it can take it right now.
  const machineNames = [...new Set(cfg.machines.map((m) => m.name))];
  const beats = await heartbeats(machineNames);
  const now = Date.now();
  const choices: MachineChoice[] = machineNames.map((name) => {
    const beat = beats.find((b) => b.name === name);
    const state = cfg.machines.some((m) => m.name === name && m.paused) ? "paused" : beat && now - Date.parse(beat.at) < CLAIMER_ONLINE_MS ? "online" : "offline";
    return { name, state };
  });
  // Claimed by a machine since removed in Settings: it waits for that machine unless retried.
  const orphaned = Boolean(s && isLive(job.stage) && !cfg.machines.some((m) => m.name === s.orchestrator));
  const hidden = (
    <>
      <input type="hidden" name="repo" value={job.repo} />
      <input type="hidden" name="number" value={job.number} />
    </>
  );
  const prUrl = s?.pr ? `https://github.com/${job.repo}/pull/${s.pr}` : null;
  const stageModel = (stage: Stage) => (s && ["triage", "investigating", "implementing", "verifying"].includes(stage) ? modelFor(s, stage) : null);

  const approved = job.labels.includes(ACTION_LABELS.mergeApproved);
  const changesAsked = job.labels.includes(ACTION_LABELS.changesRequested);
  // Look again soon while the factory still has to act on what the owner just sent.
  const acting = (job.stage === "waiting" && job.answered) || (job.stage === "pr" && (approved || changesAsked));

  return (
    <>
      <AutoRefresh seconds={acting ? 4 : 20} />
      {!popup && (
      <PanelHeader
        title={`${job.repo}#${job.number}`}
        actions={
          <Button render={<Link href="/" />} variant="ghost" size="sm">
            <ArrowLeftIcon />
            Jobs
          </Button>
        }
      />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto bg-card">
        <div className="mx-auto grid w-full max-w-6xl lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:divide-x">
          <div className="min-w-0">
            <div className="flex flex-col gap-2.5 px-4.5 py-4">
              <div className="font-mono text-xs text-faint">
                {job.repo}#{job.number}
                {s?.branch ? ` · ${s.branch}` : ""}
              </div>
              <h2 className="text-base font-semibold text-pretty">{job.title}</h2>
              {job.stage === "queued" && <TagForm key={tagLabelsOf(job.labels).join(",")} repo={job.repo} number={job.number} labels={job.labels} />}
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="gap-1.5 rounded-md font-normal">
                  <StageDot stage={job.stage} className="size-1.5" />
                  {STAGE_META[job.stage].label}
                </Badge>
                {job.stage === "queued" && isPrioritised(job.labels) && <Badge className="rounded-md">Prioritised</Badge>}
                <ModelChip model={currentModel(job)} />
                <span className="ms-auto flex items-center gap-1.5">
                  {job.stage === "queued" && (
                    <form action={startNow}>
                      {hidden}
                      <SubmitButton variant="default" size="sm" title="Start this job now, even while the queue is paused" disabled={job.labels.includes(ACTION_LABELS.start)}>
                        <PlayIcon />
                        {job.labels.includes(ACTION_LABELS.start) ? "Starting…" : "Start"}
                      </SubmitButton>
                    </form>
                  )}
                  {job.stage === "queued" && (
                    <form action={isPrioritised(job.labels) ? unprioritise : prioritise}>
                      {hidden}
                      <SubmitButton variant="outline" size="sm">
                        {isPrioritised(job.labels) ? "Remove priority" : "Prioritise"}
                      </SubmitButton>
                    </form>
                  )}
                  {prUrl && (
                    <Button render={<a href={prUrl} target="_blank" rel="noreferrer" />} variant="outline" size="sm">
                      Pull request
                      <ExternalLinkIcon />
                    </Button>
                  )}
                  <Button render={<a href={job.url} target="_blank" rel="noreferrer" />} variant="outline" size="sm">
                    Issue
                    <ExternalLinkIcon />
                  </Button>
                </span>
              </div>
              <p className="text-muted-foreground">{STAGE_META[job.stage].description}</p>
            </div>

            <Section title="Issue">
              {job.body === undefined ? (
                <p className="text-muted-foreground">Issue details are loading. The title and link above are current.</p>
              ) : (
                <>
                  {keyLabels(job.labels).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {keyLabels(job.labels).map((label) => (
                        <Badge key={label} variant="outline" className="rounded-md font-normal">
                          {label}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {job.body.trim() ? (
                    <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{job.body.trim()}</p>
                  ) : (
                    <p className="text-muted-foreground">This issue has no description.</p>
                  )}
                </>
              )}
            </Section>

            {job.stage === "waiting" && s?.question && (
              <Callout tone="warning" title="Question for you">
                <p className="whitespace-pre-wrap">{s.question}</p>
                {job.answered ? (
                  <p className="text-muted-foreground">Answered. The agent picks your answer up in a moment.</p>
                ) : (
                  <form action={answer} className="flex flex-col gap-2">
                    {hidden}
                    <Textarea name="answer" required placeholder="Your answer. It's posted on the issue as you." />
                    <div>
                      <SubmitButton size="sm">Answer</SubmitButton>
                    </div>
                  </form>
                )}
              </Callout>
            )}

            {job.stage === "pr" && (
              <Section title="Merge decision">
                <MergeDecision assessment={s?.assessment ?? null} repo={job.repo} number={job.number} pr={s?.pr} state={approved ? "approved" : changesAsked ? "changes" : "open"} />
              </Section>
            )}

            {orphaned && (
              <Callout tone="warning" title="Its machine was removed">
                <p>
                  {s!.orchestrator} claimed this job and was then removed. Its agent may still be running there. Join that machine again to carry on where it stopped, or retry to start a new attempt on
                  another machine (the old agent is stopped if that machine ever joins again).
                </p>
                <form action={retry}>
                  {hidden}
                  <SubmitButton size="sm">Retry on another machine</SubmitButton>
                </form>
              </Callout>
            )}

            {(job.stage === "failed" || job.stage === "stopped") && (
              <Callout tone={job.stage === "failed" ? "destructive" : "muted"} title={job.stage === "failed" ? "Failed" : "Stopped"}>
                <p className="whitespace-pre-wrap">{s?.timeline.at(-1)?.summary}</p>
                <form action={retry} className="flex flex-col gap-2">
                  {hidden}
                  <Textarea name="note" placeholder="Note for the next attempt (optional)" />
                  <div className="flex gap-2">
                    <SubmitButton size="sm">Retry</SubmitButton>
                    {job.stage === "failed" && (
                      <SubmitButton formAction={dismiss} variant="outline" size="sm">
                        Dismiss
                      </SubmitButton>
                    )}
                    {job.stage === "failed" && (
                      <SubmitButton formAction={retryAnyway} variant="outline" size="sm" title="Start a new attempt with a fresh send-back count. Only when you choose it; the factory never does this itself.">
                        Retry anyway
                      </SubmitButton>
                    )}
                  </div>
                </form>
              </Callout>
            )}

            <Separator />
            <Section title="Timeline">
              <StageTimeline timeline={s?.timeline ?? []} models={stageModel} pausedUntil={s?.pausedUntil ?? null} />
            </Section>

            {s && (
              <>
                <Separator />
                <Section title={isLive(job.stage) ? "Live output" : `Output of attempt ${s.attempt}`}>
                  <LiveOutput
                    job={`${job.repo}#${job.number}`}
                    attempt={s.attempt}
                    live={isLive(job.stage)}
                    realtime={isLive(job.stage) ? realtimeFor(activityChannel(`${job.repo}#${job.number}`, s.attempt)) : null}
                  />
                </Section>
              </>
            )}

            {s && (s.assessment?.screenshots.length ?? 0) > 0 && (
              <>
                <Separator />
                <Section title="Screenshots">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {s.assessment!.screenshots.map((shot) => (
                      <figure key={shot.url} className="flex flex-col gap-1">
                        <a href={shot.url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-lg border">
                          {/* eslint-disable-next-line @next/next/no-img-element -- served through the panel, which reads the private repo */}
                          <img src={shotSrc(shot.url)} alt={shot.caption} className="w-full" loading="lazy" />
                        </a>
                        <figcaption className="text-xs text-muted-foreground">{shot.caption}</figcaption>
                      </figure>
                    ))}
                  </div>
                </Section>
              </>
            )}
          </div>

          <div className="min-w-0 max-lg:border-t">
            <Section title="Run">
              {s ? (
                <dl className="divide-y">
                  <Fact label="Attempt">{s.attempt}</Fact>
                  <Fact label="Tags">
                    {tagLabelsOf(job.labels).length > 0 ? (
                      <span className="flex flex-wrap justify-end gap-1">
                        {tagLabelsOf(job.labels).map((tag) => (
                          <span key={tag} className="rounded bg-muted px-1 font-mono text-xs">{tag}</span>
                        ))}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                    {s.tagNotes.length > 0 && (
                      <ul data-tag-notes className="mt-1 space-y-0.5 text-xs text-warning">
                        {s.tagNotes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    )}
                  </Fact>
                  <Fact label="Harness">{s.harness === "claude" ? "Claude Code" : "Codex"}</Fact>
                  <Fact label="Model now">
                    <ModelChip model={currentModel(job)} />
                  </Fact>
                  <Fact label="Runs on">
                    {s.executor === "box" ? (
                      <>
                        Upstash Box{s.boxId ? <> <a href={`https://console.upstash.com/box/${encodeURIComponent(s.boxId)}`} target="_blank" rel="noreferrer" className="font-mono text-xs underline">{s.boxId}</a></> : FINAL_STAGES.includes(s.timeline.at(-1)?.stage as Stage) ? " (deleted)" : null} · via {s.orchestrator}
                      </>
                    ) : (
                      `Local · ${s.orchestrator}`
                    )}
                    {s.snapshotId && !s.boxId ? " (hibernated)" : ""}
                  </Fact>
                  <Fact label="Branch">
                    <span className="font-mono text-xs">{s.branch ?? "—"}</span>
                  </Fact>
                  <Fact label="Spend">
                    <span className="font-mono">{formatUsd(job.spendUsd)}</span> <span className="text-xs text-faint">API-equivalent</span>
                  </Fact>
                  {Object.keys(s.spend).length > 1 && (
                    <Fact label="By attempt">
                      <span className="font-mono text-xs">
                        {Object.entries(s.spend)
                          .map(([a, u]) => `#${a} ${formatUsd(u.costUsd)}`)
                          .join(" · ")}
                      </span>
                    </Fact>
                  )}
                  {s.merged && (
                    <Fact label="Merged">
                      <span className="font-mono text-xs">{s.merged.sha.slice(0, 7)}</span> into {s.merged.base}
                      {s.merged.reverted ? " · reverted, the branch turned red" : s.merged.watchEnded ? "" : " · watching CI"}
                    </Fact>
                  )}
                </dl>
              ) : (
                <p className="text-muted-foreground">No status yet.</p>
              )}
              {job.stage !== "pr" && job.stage !== "done" && choices.length > 0 && (
                <div className="mt-4">
                  <MachineForm hidden={hidden} running={s?.orchestrator ?? null} pinned={pinnedMachine(job.labels)} machines={choices} />
                </div>
              )}
              {isLive(job.stage) && (
                <form action={stop}>
                  {hidden}
                  <SubmitButton variant="destructive-outline" size="sm">
                    Stop this job
                  </SubmitButton>
                </form>
              )}
            </Section>

            {s?.evidence && (
              <>
                <Separator />
                <Section title={`Verified · ${s.evidence.passed ? "passed" : "failed"} at ${s.evidence.sha.slice(0, 7)}`}>
                  <ul className="flex flex-col gap-1">
                    {s.evidence.checks.map((c) => (
                      <li key={c.name} className="flex items-center gap-2 font-mono text-xs">
                        <span className={cn("size-1.5 rounded-full", c.exitCode === 0 ? "bg-success" : "bg-destructive")} />
                        {c.name}
                      </li>
                    ))}
                  </ul>
                </Section>
              </>
            )}

            {s && s.agents.length > 0 && (
              <>
                <Separator />
                <Section title={`Agents · ${s.agents.length}`}>
                  <ul className="flex flex-col gap-1.5">
                    {s.agents.map((a) => (
                      <li key={a.id} className={cn("flex items-center gap-2", a.parentId && "ps-4")}>
                        <span className={cn("size-1.5 shrink-0 rounded-full", a.state === "running" ? "animate-pulse bg-primary" : "bg-success")} />
                        <span className="min-w-0 flex-1 truncate">{a.label}</span>
                        <ModelChip model={a.model} />
                      </li>
                    ))}
                  </ul>
                </Section>
              </>
            )}
          </div>
        </div>
      </div>
      {!popup && <PanelFooter summary={STAGE_META[job.stage].label} />}
    </>
  );
}
