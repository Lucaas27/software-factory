"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const WATCH_MS = 30_000;

/** `newest` is the time of the freshest plan reading the page shows; a newer one ends the wait early, because the plans are read per account, not per machine. */
/** Asks every machine to read both plans' usage again, then re-reads the page for a few seconds while the answers come in. */
export function RefreshPlans({ newest }: { newest: string }) {
  const router = useRouter();
  const [since, setSince] = useState<number | null>(null);

  useEffect(() => {
    if (since !== null && newest && Date.parse(newest) >= since) setSince(null);
  }, [newest, since]);

  useEffect(() => {
    if (since === null) return;
    const id = setInterval(() => {
      if (Date.now() - since > WATCH_MS) return setSince(null);
      router.refresh();
    }, 2500);
    return () => clearInterval(id);
  }, [since, router]);

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={since !== null}
      onClick={() => {
        // Watch for answers from now on, whatever the request does: the button never stays stuck.
        setSince(Date.now());
        void fetch("/api/plans/refresh", { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
      }}
    >
      {since !== null ? "Refreshing…" : "Refresh now"}
    </Button>
  );
}
