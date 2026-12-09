"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";

/**
 * Machines › Take new jobs: turns this machine's claim switch on or off. Every machine has its own
 * switch; the total number of jobs running at once is shared across all of them.
 */
export function ClaimMachine({ name, on, disabled, title, set }: { name: string; on: boolean; disabled: boolean; title: string; set: (name: string, on: boolean) => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      size="xs"
      variant={on ? "secondary" : "outline"}
      disabled={disabled || pending}
      title={title}
      onClick={() =>
        start(async () => {
          // Only the server action crosses the server/client boundary; the name is chosen here.
          await set(name, !on);
          router.refresh();
        })
      }
    >
      {pending ? "Saving…" : on ? "Stop taking new jobs" : "Take new jobs here"}
    </Button>
  );
}
