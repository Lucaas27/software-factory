"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { saveSettingsAction, type SaveState } from "@/app/actions";
import { Button } from "@/components/ui/button";

const initial: SaveState = { status: "idle" };
const Ctx = createContext<SaveState>(initial);

/** Wraps the settings fields; the save bar inside reads the result of the last save. */
export function SettingsForm({ children }: { children: ReactNode }) {
  const [state, action] = useActionState(saveSettingsAction, initial);
  // React resets a form that uses `action={fn}` to its default values when the action ends, and the
  // defaults are the values the page was rendered with, so every dropdown would snap back to what
  // it was before saving. Submitting through onSubmit leaves the fields as the user set them.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={submit} className="contents">
      <StateContext state={state}>{children}</StateContext>
    </form>
  );
}

function StateContext({ state, children }: { state: SaveState; children: ReactNode }) {
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

/** Save button: disabled with a spinner while saving, then a saved or error message. */
export function SettingsSaveBar() {
  const { pending } = useFormStatus();
  const state = useContext(Ctx);
  const [shown, setShown] = useState(true);
  useEffect(() => {
    setShown(true);
    if (state.status !== "saved") return;
    const t = setTimeout(() => setShown(false), 4000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div className="flex items-center gap-3">
      <Button type="submit" loading={pending} disabled={pending}>
        {pending ? "Saving…" : "Save settings"}
      </Button>
      <span role="status" aria-live="polite" className="text-sm">
        {!pending && shown && state.status === "saved" && <span className="text-success">Settings saved</span>}
        {!pending && state.status === "error" && <span className="text-destructive">{state.message}</span>}
      </span>
    </div>
  );
}
