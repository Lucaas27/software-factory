"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { setQueuePaused } from "@/app/actions";
import { Button } from "@/components/ui/button";

const SETTLE_MS = 15_000;

/**
 * The queue bar above the jobs. Paused: says no machine starts queued work and offers Resume.
 * Running: offers Pause. The panel re-reads the page for a few seconds after a press, since
 * every machine reads the new setting within a wake.
 */
export function QueueBar({ paused, queued, pausedRepos = [] }: { paused: boolean; queued: number; pausedRepos?: readonly string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [since, setSince] = useState<number | null>(null);

  useEffect(() => {
    if (since === null) return;
    const id = setInterval(() => {
      if (Date.now() - since > SETTLE_MS) return setSince(null);
      router.refresh();
    }, 2000);
    return () => clearInterval(id);
  }, [since, router]);

  const waiting = pending || since !== null;
  const waitingWord = queued === 1 ? "1 queued job waits" : `${queued} queued jobs wait`;

  return (
    <div
      role="status"
      data-queue-paused={paused ? "true" : "false"}
      className={
        paused
          ? "flex flex-wrap items-center gap-3 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm md:px-5"
          : "flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm text-muted-foreground md:px-5"
      }
    >
      <span className={paused ? "font-medium text-warning" : undefined}>{paused ? "Queue paused" : "Queue running"}</span>
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
        {paused
          ? `No machine starts ${queued > 0 ? waitingWord : "queued work"}. Jobs already running keep going.`
          : "Machines start queued jobs as slots free up."}
      </span>
      {pausedRepos.length > 0 && (
        <span className="text-xs text-warning">
          Paused repo{pausedRepos.length === 1 ? "" : "s"}: {pausedRepos.map((r) => r.split("/")[1] ?? r).join(", ")}
        </span>
      )}
      <Button
        type="button"
        size="xs"
        variant={paused ? "default" : "outline"}
        disabled={waiting}
        onClick={() =>
          start(async () => {
            await setQueuePaused(!paused);
            setSince(Date.now());
            router.refresh();
          })
        }
      >
        {waiting ? (paused ? "Resuming…" : "Pausing…") : paused ? "Resume queue" : "Pause queue"}
      </Button>
    </div>
  );
}
