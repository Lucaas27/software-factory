import { claimersOf } from "@/lib/claimer";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { Board, JobList, StatsStrip } from "@/components/panel/board";
import { QueueBar } from "@/components/queue-pause";
import { LanesToggle, RepoLanes } from "@/components/panel/lanes";
import { PanelFooter, PanelHeader, type JobView } from "@/components/panel/header";
import { RepoFilter } from "@/components/panel/repo-filter";
import { Button } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { withoutCleared } from "@/lib/board-clear";
import { boardCleared, currentLease, heartbeats } from "@/lib/runtime-control";
import { config as panelConfig } from "@/lib/config";
import { stalls } from "@/lib/stalled";
import { StalledBanner } from "@/components/stalled-banner";
import { inbox, loadJobs, needsOwner, repos } from "@/lib/jobs";
import { blockedOnly } from "@/lib/blocked";
import { JOBS, realtimeFor } from "@/lib/realtime";
import { LANES_COOKIE, lanesOf, lanesOn } from "@/lib/lanes";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function Jobs({ searchParams }: { searchParams: Promise<{ view?: string; repo?: string; blocked?: string }> }) {
  await requireOwner();
  const { view: rawView, repo, blocked: rawBlocked } = await searchParams;
  const blockedOn = rawBlocked === "1";
  const view: JobView = rawView === "list" ? "list" : "board";
  const [loaded, enabled, s, cleared, lanes, machineNames] = await Promise.all([
    loadJobs(),
    repos(),
    loadSettings(),
    boardCleared(),
    cookies().then((c) => lanesOn(c.get(LANES_COOKIE)?.value)),
    panelConfig({ fresh: true }).then((c) => c.machines.map((m) => m.name)),
  ]);
  const [beats, lease, claimCfg] = await Promise.all([heartbeats(machineNames), currentLease(), panelConfig({ fresh: true })]);
  const stalled = stalls({ beats, jobs: loaded, lease, claimers: claimersOf(claimCfg), cap: s.maxInFlight, queuePaused: s.queuePaused, pausedRepos: Object.entries(s.repos).filter(([, r]) => r.paused).map(([name]) => name), now: Date.now() });
  const rt = realtimeFor(JOBS);
  const all = withoutCleared(loaded, cleared);
  const scoped = repo ? all.filter((j) => j.repo === repo) : all;
  const jobs = blockedOn ? blockedOnly(scoped) : scoped;
  const needsYou = needsOwner(inbox(jobs, Object.fromEntries(Object.entries(s.repos).map(([k, v]) => [k, v.merge])))).length;
  const query = (v: string, r: string | undefined, blocked: boolean) => {
    const q = new URLSearchParams({ view: v });
    if (r) q.set("repo", r);
    if (blocked) q.set("blocked", "1");
    return `/?${q}`;
  };
  const href = (v: string, r = repo) => query(v, r, blockedOn);
  const open = jobs.filter((j) => j.state === "open").length;

  return (
    <>
      <AutoRefresh realtime={rt} />
      <PanelHeader
        title="Jobs"
        jobView={{ current: view, hrefs: { board: href("board"), list: href("list") } }}
        actions={
          <>
            <Button render={<Link href={query(view, repo, !blockedOn)} />} variant={blockedOn ? "default" : "outline"} size="sm" aria-pressed={blockedOn}>
              Blocked only
            </Button>
            <LanesToggle on={lanes} />
            <RepoFilter repos={enabled.map((r) => `${r.owner}/${r.repo}`)} current={repo ?? null} view={view} />
            <Button render={<Link href="/new" />} size="sm">
              <PlusIcon />
              New job
            </Button>
          </>
        }
      />
      <StatsStrip jobs={jobs} needsYou={needsYou} maxInFlight={s.maxInFlight ?? null} />
      <StalledBanner stalls={stalled} />
      <QueueBar paused={s.queuePaused} queued={jobs.filter((j) => j.state === "open" && j.stage === "queued").length} pausedRepos={Object.entries(s.repos).filter(([, r]) => r.paused).map(([name]) => name)} />
      {jobs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="font-medium">No factory jobs in the last 30 days</p>
          <p className="max-w-sm text-muted-foreground">
            Label an issue <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">factory</code> in an enabled repository, or file one from New job.
          </p>
        </div>
      ) : lanes ? (
        <RepoLanes lanes={lanesOf(jobs)} layout={view} pausedRepos={Object.entries(s.repos).filter(([, r]) => r.paused).map(([name]) => name)} />
      ) : view === "list" ? (
        <JobList jobs={jobs} />
      ) : (
        <Board jobs={jobs} />
      )}
      <PanelFooter note={rt ? "Updates live" : undefined} summary={`${jobs.length} jobs · ${open} open`} keys={[]} />
    </>
  );
}
