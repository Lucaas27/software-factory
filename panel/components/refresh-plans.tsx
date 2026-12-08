"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

const WATCH_MS = 30_000;

/** Asks every machine to read both plans' usage again, then re-reads the page for a few seconds while the answers come in. */
export function RefreshPlans({ refresh }: { refresh: () => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [since, setSince] = useState<number | null>(null);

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
      disabled={pending || since !== null}
      onClick={() =>
        start(async () => {
          await refresh();
          setSince(Date.now());
        })
      }
    >
      {pending || since !== null ? "Refreshing…" : "Refresh now"}
    </Button>
  );
}
