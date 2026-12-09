"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";

/**
 * Chooses this machine to claim new jobs, or gives the choice back to whichever machine is free.
 * Only one machine can be chosen; the others stop claiming while it is online.
 */
export function ClaimMachine({ name, chosen, disabled, title, set }: { name: string; chosen: boolean; disabled: boolean; title: string; set: (name: string | null) => Promise<void> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      size="xs"
      variant={chosen ? "secondary" : "outline"}
      disabled={disabled || pending}
      title={title}
      onClick={() =>
        start(async () => {
          // Only the server action crosses the server/client boundary; the name is chosen here.
          await set(chosen ? null : name);
          router.refresh();
        })
      }
    >
      {pending ? "Saving…" : chosen ? "Let any machine claim" : "Claim new jobs here"}
    </Button>
  );
}
