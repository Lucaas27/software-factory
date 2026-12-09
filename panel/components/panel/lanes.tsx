"use client";

import { ChevronDownIcon, PauseIcon, PlayIcon, RowsIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setRepoPaused } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { LANES_COOKIE, type Lane, repoName } from "@/lib/lanes";
import { cn } from "@/lib/utils";
import { Board, JobList } from "./board";
import type { JobView } from "./header";

/** Turns the repository lanes on or off. The choice is kept in a cookie, so it is remembered per browser. */
export function LanesToggle({ on }: { on: boolean }) {
  const router = useRouter();
  return (
    <Button
      variant={on ? "secondary" : "outline"}
      size="sm"
      aria-pressed={on}
      title="Group jobs into a lane per repository"
      onClick={() => {
        document.cookie = `${LANES_COOKIE}=${on ? "0" : "1"}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      <RowsIcon />
      Lanes
    </Button>
  );
}

/** Pauses or resumes one repo's queue from its lane header. The lane shows the paused state until the page refresh brings it in. */
function LanePause({ repo, paused }: { repo: string; paused: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant={paused ? "default" : "ghost"}
      size="xs"
      aria-pressed={paused}
      disabled={pending}
      title={paused ? "Resume this repo's queue" : "Pause this repo's queue. Running jobs carry on."}
      onClick={(e) => {
        e.stopPropagation();
        start(async () => {
          await setRepoPaused(repo, !paused);
          router.refresh();
        });
      }}
    >
      {paused ? <PlayIcon /> : <PauseIcon />}
      {pending ? (paused ? "Resuming…" : "Pausing…") : paused ? "Resume" : "Pause"}
    </Button>
  );
}

function LaneSection({ lane, layout, paused }: { lane: Lane; layout: JobView; paused: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <section data-lane={lane.repo} data-lane-paused={paused ? "true" : "false"} className="shrink-0 border-b">
      <div className={cn("flex h-9 w-full items-center gap-2 bg-muted/72 px-3 text-sm", paused && "bg-warning/10")}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:opacity-80"
        >
          <ChevronDownIcon className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden />
          <span className="min-w-0 truncate font-medium" title={lane.repo}>
            {repoName(lane.repo)}
          </span>
          <span className="truncate font-mono text-xs text-muted-foreground">{lane.repo}</span>
          {paused && <span className="shrink-0 rounded bg-warning/20 px-1.5 py-0.5 text-xs font-medium text-warning">Queue paused</span>}
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">{lane.jobs.length}</span>
        </button>
        <LanePause repo={lane.repo} paused={paused} />
      </div>
      {open && (
        <div className={cn("h-[60vh] min-h-72", layout === "board" ? "flex" : "flex flex-col")}>
          {layout === "board" ? <Board jobs={lane.jobs} /> : <JobList jobs={lane.jobs} />}
        </div>
      )}
    </section>
  );
}

/** Jobs grouped into one collapsible lane per repository, each lane keeping the board's columns or the list's rows. */
export function RepoLanes({ lanes, layout, pausedRepos }: { lanes: readonly Lane[]; layout: JobView; pausedRepos: readonly string[] }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {lanes.map((lane) => (
        <LaneSection key={lane.repo} lane={lane} layout={layout} paused={pausedRepos.includes(lane.repo)} />
      ))}
    </div>
  );
}
