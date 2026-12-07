"use client";

import { useEffect, useState } from "react";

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
    <main style={{ maxWidth: 640 }}>
      <h1>{limited ? "GitHub's hourly limit is used up" : "This page couldn't load"}</h1>
      {limited ? (
        <p>
          The factory has used {quota.limit - quota.remaining} of its {quota.limit} GitHub requests this hour. The panel reads everything from GitHub, so pages can&apos;t load until the
          limit resets at <b>{new Date(quota.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b>. Running jobs carry on.
        </p>
      ) : (
        <p className="muted">Something went wrong reading from GitHub. Try again in a moment.</p>
      )}
      {quota && !limited && <p className="muted">GitHub quota: {quota.remaining} of {quota.limit} requests left this hour.</p>}
      <p><button className="primary" onClick={reset}>Try again</button></p>
    </main>
  );
}
