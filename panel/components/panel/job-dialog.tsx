"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "@/components/ui/dialog";

/**
 * A job opened from the board, like a Jira card: closing it returns to the board.
 * The full job page is an explicit choice in the header.
 */
export function JobDialog({ repo, number, href, children }: { repo: string; number: string; href: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        router.back();
      }}
    >
      <DialogPopup className="h-[min(88svh,52rem)] max-w-6xl" showCloseButton>
        <div className="flex shrink-0 items-center gap-2 border-b py-2.5 ps-4.5 pe-12">
          <DialogTitle className="min-w-0 flex-1 truncate font-mono text-sm font-normal text-muted-foreground">
            {repo}#{number}
          </DialogTitle>
          {/* A plain link: a soft navigation to /jobs would open this popup again. */}
          <Button render={<a href={href} />} variant="outline" size="sm">
            Open full page
            <ExternalLinkIcon />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </DialogPopup>
    </Dialog>
  );
}
