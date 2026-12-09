import Link from "next/link";
import { TriangleAlertIcon } from "lucide-react";
import type { Stall } from "@/lib/stalled";

/** Shown above the board and on Machines while a machine holds a claim and moves nothing. Renders nothing when there are none. */
export function StalledBanner({ stalls }: { stalls: readonly Stall[] }) {
  if (stalls.length === 0) return null;
  return (
    <section role="alert" aria-label="Stalled machines" className="flex flex-col gap-2 border-b border-warning/40 bg-warning/10 px-4 py-3 text-sm md:px-5">
      {stalls.map((s) => (
        <p key={s.key} className="flex items-start gap-2">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0">
            <span className="font-medium">{s.message}</span> <span className="text-muted-foreground">{s.unblock}</span>{" "}
            <Link href={`/jobs/${s.job.repo}/${s.job.number}`} className="font-medium underline underline-offset-2">
              Open #{s.job.number}
            </Link>
          </span>
        </p>
      ))}
    </section>
  );
}
