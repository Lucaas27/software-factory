"use client";

import { ChevronDownIcon, RowsIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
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

function LaneSection({ lane, layout }: { lane: Lane; layout: JobView }) {
  const [open, setOpen] = useState(true);
  return (
    <section data-lane={lane.repo} className="shrink-0 border-b">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-9 w-full items-center gap-2 bg-muted/72 px-3 text-left text-sm hover:bg-accent/50"
      >
        <ChevronDownIcon className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden />
        <span className="min-w-0 truncate font-medium" title={lane.repo}>
          {repoName(lane.repo)}
        </span>
        <span className="truncate font-mono text-xs text-muted-foreground">{lane.repo}</span>
        <span className="ms-auto text-xs text-muted-foreground tabular-nums">{lane.jobs.length}</span>
      </button>
      {open && (
        <div className={cn("h-[60vh] min-h-72", layout === "board" ? "flex" : "flex flex-col")}>
          {layout === "board" ? <Board jobs={lane.jobs} /> : <JobList jobs={lane.jobs} />}
        </div>
      )}
    </section>
  );
}

/** Jobs grouped into one collapsible lane per repository, each lane keeping the board's columns or the list's rows. */
export function RepoLanes({ lanes, layout }: { lanes: readonly Lane[]; layout: JobView }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {lanes.map((lane) => (
        <LaneSection key={lane.repo} lane={lane} layout={layout} />
      ))}
    </div>
  );
}
