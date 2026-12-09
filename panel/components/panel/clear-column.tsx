"use client";

import { useState, useTransition } from "react";
import { clearColumn } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Clearable } from "@/lib/board-clear";

/** Hides a finished column's cards from the board after a confirmation. Issues, PRs and spend are untouched. */
export function ClearColumn({ column, label, count }: { column: Clearable; label: string; count: number }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  if (count === 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="xs" className="ms-auto -my-1 h-6 px-1.5 text-xs text-muted-foreground" />}>Clear</DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Clear {label}?</DialogTitle>
          <DialogDescription>
            Hides {count} {count === 1 ? "job" : "jobs"} from this column. Issues, pull requests and spend history stay as they are, and a job that changes again shows up again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const form = new FormData();
                form.set("column", column);
                await clearColumn(form);
                setOpen(false);
              })
            }
          >
            Clear {label}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
