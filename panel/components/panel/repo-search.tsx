"use client";

import { SearchIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** Filters the list as you type; the query lives in the URL, so it survives reloads and sharing. */
export function RepoSearch({ className }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function update(q: string) {
    setValue(q);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (q.trim()) next.set("q", q.trim());
      else next.delete("q");
      next.delete("page");
      const s = next.toString();
      start(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
    }, 200);
  }

  return (
    <form role="search" action={pathname} className={cn("relative", className)} onSubmit={(e) => e.preventDefault()}>
      <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        name="q"
        value={value}
        onChange={(e) => update(e.target.value)}
        placeholder="Search repositories"
        aria-label="Search repositories"
        autoComplete="off"
        className="h-8 w-full rounded-lg border border-input bg-background ps-8 pe-8 text-sm shadow-xs/5 outline-none ring-ring/24 focus-visible:border-ring focus-visible:ring-[3px] dark:bg-input/32"
      />
      {pending && <Spinner className="absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2" aria-label="Searching" />}
    </form>
  );
}
