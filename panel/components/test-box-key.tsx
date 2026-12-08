"use client";

import { useActionState } from "react";
import { testBoxKey, type BoxTest } from "@/app/setup-actions";
import { Button } from "@/components/ui/button";

/** Checks the saved Upstash Box key against Upstash and says whether it works. */
export function TestBoxKey() {
  const [result, action, pending] = useActionState<BoxTest>(testBoxKey, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Testing…" : "Test connection"}
      </Button>
      {result && (
        <span role="status" className={`text-xs ${result.ok ? "text-success" : "text-destructive"}`}>
          {result.message}
        </span>
      )}
    </form>
  );
}
