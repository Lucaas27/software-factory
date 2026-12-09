"use client";

import { startTransition, useActionState, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { saveRepoAction, type SaveState } from "@/app/actions";
import { Button } from "@/components/ui/button";

const initial: SaveState = { status: "idle" };

/**
 * One repo's settings form. It submits through onSubmit rather than an action prop: React resets an
 * action form to the values it was rendered with once the action ends, so a saved dropdown or checkbox would
 * snap back to its old value. Submitting this way leaves the fields as the user set them, and the page
 * refresh that follows the save brings in the stored values.
 */
export function RepoForm({ repo, className, children }: { repo: string; className?: string; children: ReactNode }) {
  const [state, action] = useActionState(saveRepoAction, initial);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={submit} className={className}>
      <input type="hidden" name="repo" value={repo} />
      {children}
      <SaveBar state={state} />
    </form>
  );
}

function SaveBar({ state }: { state: SaveState }) {
  const { pending } = useFormStatus();
  const [shown, setShown] = useState(true);
  useEffect(() => {
    setShown(true);
    if (state.status !== "saved") return;
    const t = setTimeout(() => setShown(false), 4000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="outline" size="sm" loading={pending} disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      <span role="status" aria-live="polite" className="text-sm">
        {!pending && shown && state.status === "saved" && <span className="text-success">Saved</span>}
        {!pending && state.status === "error" && <span className="text-destructive">{state.message}</span>}
      </span>
    </div>
  );
}
