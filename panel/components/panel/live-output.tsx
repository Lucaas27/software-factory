"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type Line = { at: string; text: string; tool: string | null; nested: boolean };

/** What the agent is saying and running, polled every few seconds while the job is live. */
export function LiveOutput({ job, attempt, live }: { job: string; attempt: number; live: boolean }) {
  const [lines, setLines] = useState<Line[] | null>(null);
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      const res = await fetch(`/api/jobs/activity?${new URLSearchParams({ job, attempt: String(attempt) })}`, { cache: "no-store" }).catch(() => null);
      if (!stop && res?.ok) setLines(((await res.json()) as { lines: Line[] }).lines);
    };
    void load();
    if (!live) return () => void (stop = true);
    const id = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [job, attempt, live]);

  // Follow new lines unless the reader scrolled up.
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  if (lines === null) return <p className="text-muted-foreground">Loading…</p>;
  if (lines.length === 0) return <p className="text-muted-foreground">{live ? "Nothing yet. Lines show up here as the agent works." : "No output was recorded for this attempt."}</p>;
  return (
    <ol
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="max-h-96 overflow-y-auto rounded-lg border bg-muted/40 p-2 font-mono text-xs leading-5"
    >
      {lines.map((l, i) => (
        <li key={i} className={cn("flex gap-2", l.nested && "ps-4 text-muted-foreground")}>
          <time className="shrink-0 text-muted-foreground tabular-nums">{l.at.slice(11, 19)}</time>
          {l.tool ? (
            <span className="min-w-0 break-words">
              <span className="font-semibold text-foreground">{l.tool}</span> {l.text}
            </span>
          ) : (
            <span className="min-w-0 break-words font-sans">{l.text}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
