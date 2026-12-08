"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";

const GIVE_UP_MS = 5 * 60_000;

/**
 * "Update now" with a visible state: after the press it shows "Updating…" and re-reads the page
 * every few seconds until every machine reports the new build (`outdated` reaches 0) or time runs out.
 */
export function UpdateMachines({ outdated, update }: { outdated: number; update: () => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [since, setSince] = useState<number | null>(null);
  const waiting = since !== null && outdated > 0;

  useEffect(() => {
    if (since === null) return;
    if (outdated === 0) return setSince(null);
    const id = setInterval(() => {
      if (Date.now() - since > GIVE_UP_MS) return setSince(null);
      router.refresh();
    }, 3000);
    return () => clearInterval(id);
  }, [since, outdated, router]);

  if (outdated === 0 && since === null) return null;
  return (
    <Button
      type="button"
      size="sm"
      disabled={pending || waiting}
      onClick={() =>
        start(async () => {
          await update();
          setSince(Date.now());
        })
      }
    >
      {pending || waiting ? "Updating…" : "Update now"}
    </Button>
  );
}
