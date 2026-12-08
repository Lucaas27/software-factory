"use client";

import { useEffect, useRef, useState } from "react";
import { listen, type Listener, type RealtimeInfo } from "@factory/orchestrator/realtime";
import { cn } from "@/lib/utils";

type Line = { at: string; text: string; tool: string | null; nested: boolean };

/** The panel keeps this many lines per attempt; the page keeps no more. */
const KEEP = 300;

/**
 * What the agent is saying and running while the job is live. With Supabase Realtime each batch the
 * machine sends arrives at once and the page re-reads the whole list only every 30 seconds;
 * without it (or while it is down) the page polls every 3 seconds.
 */
export function LiveOutput({ job, attempt, live, realtime }: { job: string; attempt: number; live: boolean; realtime?: RealtimeInfo | null }) {
  const [lines, setLines] = useState<Line[] | null>(null);
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  // The page re-renders every few seconds with a new object; subscribe again only when it changes.
  const { url, key, topic } = realtime ?? {};

  useEffect(() => {
    let stop = false;
    let loadedAt = 0;
    let listener: Listener | null = null;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      loadedAt = Date.now();
      const res = await fetch(`/api/jobs/activity?${new URLSearchParams({ job, attempt: String(attempt) })}`, { cache: "no-store" }).catch(() => null);
      if (!stop && res?.ok) setLines(((await res.json()) as { lines: Line[] }).lines);
    };
    void load();
    if (!live) return () => void (stop = true);
    if (url && key && topic) {
      listener = listen(
        { url, key, topic },
        (event, payload) => {
          const batch = (payload as { lines?: Line[] } | null)?.lines;
          if (event === "lines" && Array.isArray(batch)) setLines((prev) => [...(prev ?? []), ...batch].slice(-KEEP));
        },
        // Catch up on anything sent while the subscription was down.
        { onState: (joined) => void (joined && load()) },
      );
    }
    const id = setInterval(() => {
      if (!listener?.joined() || Date.now() - loadedAt >= 30_000) void load();
    }, 3000);
    return () => {
      stop = true;
      clearInterval(id);
      listener?.close();
    };
  }, [job, attempt, live, url, key, topic]);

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
