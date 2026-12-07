"use client";

import { useRouter } from "next/navigation";
import { selectTriggerVariants } from "@/components/ui/select-variants";
import { cn } from "@/lib/utils";

/** Narrows the jobs page to one repository. */
export function RepoFilter({ repos, current, view }: { repos: readonly string[]; current: string | null; view: string }) {
  const router = useRouter();
  if (repos.length < 2) return null;
  return (
    <select
      aria-label="Repository"
      value={current ?? ""}
      onChange={(e) => router.push(`/?view=${view}${e.target.value ? `&repo=${encodeURIComponent(e.target.value)}` : ""}`)}
      className={cn(selectTriggerVariants({ size: "sm" }), "w-48 min-w-0 appearance-none")}
    >
      <option value="">All repositories</option>
      {repos.map((r) => (
        <option key={r}>{r}</option>
      ))}
    </select>
  );
}
