import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { Board, JobList, StatsStrip } from "@/components/panel/board";
import { QueueBar } from "@/components/queue-pause";
import { PanelFooter, PanelHeader, type JobView } from "@/components/panel/header";
import { RepoFilter } from "@/components/panel/repo-filter";
import { Button } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { withoutCleared } from "@/lib/board-clear";
import { boardCleared } from "@/lib/runtime-control";
import { inbox, loadJobs, needsOwner, repos } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function Jobs({ searchParams }: { searchParams: Promise<{ view?: string; repo?: string }> }) {
  await requireOwner();
  const { view: rawView, repo } = await searchParams;
  const view: JobView = rawView === "list" ? "list" : "board";
  const [loaded, enabled, s, cleared] = await Promise.all([loadJobs(), repos(), loadSettings(), boardCleared()]);
  const all = withoutCleared(loaded, cleared);
  const jobs = repo ? all.filter((j) => j.repo === repo) : all;
  const multiRepo = new Set(jobs.map((j) => j.repo)).size > 1;
  const repoLabels = multiRepo ? new Map(jobs.map((j) => [j.repo, j.repo.split("/")[1]!])) : undefined;
  const needsYou = needsOwner(inbox(jobs, Object.fromEntries(Object.entries(s.repos).map(([k, v]) => [k, v.merge])))).length;
  const href = (v: string, r = repo) => `/?view=${v}${r ? `&repo=${encodeURIComponent(r)}` : ""}`;
  const open = jobs.filter((j) => j.state === "open").length;

  return (
    <>
      <AutoRefresh />
      <PanelHeader
        title="Jobs"
        jobView={{ current: view, hrefs: { board: href("board"), list: href("list") } }}
        actions={
          <>
            <RepoFilter repos={enabled.map((r) => `${r.owner}/${r.repo}`)} current={repo ?? null} view={view} />
            <Button render={<Link href="/new" />} size="sm">
              <PlusIcon />
              New job
            </Button>
          </>
        }
      />
      <StatsStrip jobs={jobs} needsYou={needsYou} maxInFlight={s.maxInFlight ?? null} />
      <QueueBar paused={s.queuePaused} queued={jobs.filter((j) => j.state === "open" && j.stage === "queued").length} />
      {jobs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="font-medium">No factory jobs in the last 30 days</p>
          <p className="max-w-sm text-muted-foreground">
            Label an issue <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">factory</code> in an enabled repository, or file one from New job.
          </p>
        </div>
      ) : view === "list" ? (
        <JobList jobs={jobs} repoLabels={repoLabels} />
      ) : (
        <Board jobs={jobs} repoLabels={repoLabels} />
      )}
      <PanelFooter summary={`${jobs.length} jobs · ${open} open`} keys={[]} />
    </>
  );
}
