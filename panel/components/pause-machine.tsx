"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

const SETTLE_MS = 60_000;

/**
 * Pause / Resume for one machine. After the press it shows "Pausing…" or "Resuming…" and re-reads
 * the page every couple of seconds until the machine's heartbeat reports the new state (`reported`),
 * or a minute passes, so there is no manual reload.
 */
export function PauseMachine({ name, paused, reported, online, set }: { name: string; paused: boolean; reported: boolean; online: boolean; set: (name: string, paused: boolean) => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [since, setSince] = useState<number | null>(null);
  // The machine confirms with its next heartbeat; an offline one can't, so don't wait for it.
  const settled = !online || reported === paused;
  const waiting = since !== null && !settled;

  useEffect(() => {
    if (since === null) return;
    if (settled) return setSince(null);
    const id = setInterval(() => {
      if (Date.now() - since > SETTLE_MS) return setSince(null);
      router.refresh();
    }, 2000);
    return () => clearInterval(id);
  }, [since, settled, router]);

  const busy = pending || waiting;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={busy}
      title={paused ? "Let this machine claim new jobs again" : "Stop this machine from claiming new jobs; running jobs finish"}
      onClick={() =>
        start(async () => {
          await set(name, !paused);
          setSince(Date.now());
          router.refresh();
        })
      }
    >
      {busy ? (paused ? "Resuming…" : "Pausing…") : paused ? "Resume" : "Pause"}
    </Button>
  );
}
