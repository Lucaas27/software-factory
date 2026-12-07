"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Quota = { limit: number; remaining: number; resetAt: string };

/** Shown when a page fails. Most failures are GitHub's hourly limit, so say when it resets. */
export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [quota, setQuota] = useState<Quota | null>(null);
  useEffect(() => {
    fetch("/api/github-status")
      .then((r) => (r.ok ? r.json() : null))
      .then(setQuota)
      .catch(() => setQuota(null));
  }, []);
  const limited = quota !== null && quota.remaining < 50;
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="flex max-w-lg flex-col gap-3">
        <h1 className="text-lg font-semibold">{limited ? "GitHub's hourly limit is used up" : "This page couldn't load"}</h1>
        {limited ? (
          <p>
            The factory has used {quota.limit - quota.remaining} of its {quota.limit} GitHub requests this hour, so this page can&apos;t load until the limit resets at{" "}
            <b>{new Date(quota.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b>. Running jobs carry on.
          </p>
        ) : (
          <p className="text-muted-foreground">Something went wrong reading from GitHub. Try again in a moment.</p>
        )}
        {quota && !limited && <p className="text-xs text-muted-foreground">GitHub quota: {quota.remaining} of {quota.limit} requests left this hour.</p>}
        <div>
          <Button onClick={reset}>Try again</Button>
        </div>
      </div>
    </div>
  );
}
