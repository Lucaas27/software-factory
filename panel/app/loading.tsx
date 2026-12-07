import { Skeleton } from "@/components/ui/skeleton";

/** Shown at once on navigation while the page reads its data. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b px-4">
        <Skeleton className="h-4 w-28" />
      </div>
      <div className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 bg-background px-5 py-3.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-6 w-10" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 divide-x overflow-hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <section key={i} className="flex h-full w-72 shrink-0 flex-col">
            <div className="flex h-14 shrink-0 flex-col justify-center gap-1.5 border-b bg-muted/72 px-3">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-48" />
            </div>
            <div className="flex flex-col gap-1.5 p-2">
              {Array.from({ length: i % 3 === 0 ? 2 : 1 }, (_, j) => (
                <div key={j} className="flex flex-col gap-2 rounded-lg border bg-card p-2.5">
                  <Skeleton className="h-4 w-4/5" />
                  <Skeleton className="h-3 w-2/5" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
