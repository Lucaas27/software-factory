"use client";

import { useActionState } from "react";
import { createJoin, type JoinResult } from "@/app/setup-actions";
import { NativeSelect } from "@/components/panel/native-select";
import { Button } from "@/components/ui/button";

/** Makes a one-time join token and shows the command for a new orchestrator, once. */
export function JoinCommand() {
  const [result, action, pending] = useActionState<JoinResult, FormData>(createJoin, null);
  const machine = result && `curl -fsSL ${result.panel}/install.sh | sh -s -- ${result.token}`;
  const host =
    result &&
    `docker run -d --name software-factory --restart unless-stopped -p 4610:4610 -v software-factory:/root/.config/software-factory oven/bun:1.4.4 \\\n  sh -c "apt-get update -qq && apt-get install -y -qq git curl >/dev/null && curl -fsSL ${result.panel}/install.sh | sh -s -- ${result.token} --host"`;
  return (
    <div className="flex flex-col gap-2">
      <form action={action} className="flex flex-wrap gap-2">
        <NativeSelect name="placement" defaultValue="machine" aria-label="Where it runs" className="max-w-72">
          <option value="machine">This computer (macOS or Linux)</option>
          <option value="host">An always-on host (Docker)</option>
        </NativeSelect>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create join command"}
        </Button>
      </form>
      {result && (
        <>
          <p className="text-xs text-muted-foreground">Run this {result.placement === "machine" ? "in a terminal on that computer" : "on the host"}. It works once, within 30 minutes.</p>
          <pre className="overflow-x-auto rounded-lg border bg-muted px-3 py-2.5 font-mono text-xs whitespace-pre-wrap break-all select-all">{result.placement === "machine" ? machine : host}</pre>
        </>
      )}
    </div>
  );
}
