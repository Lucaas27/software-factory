"use client";

import { useActionState } from "react";
import { createJoin, type JoinResult } from "@/app/setup-actions";

/** Makes a one-time join token and shows the command for a new orchestrator, once. */
export function JoinCommand() {
  const [result, action, pending] = useActionState<JoinResult, FormData>(createJoin, null);
  const machine = result && `curl -fsSL ${result.panel}/install.sh | sh -s -- ${result.token}`;
  const host =
    result &&
    `docker run -d --name software-factory --restart unless-stopped -p 4610:4610 -v software-factory:/root/.config/software-factory oven/bun:1.4.4 \\\n  sh -c "apt-get update -qq && apt-get install -y -qq git curl >/dev/null && curl -fsSL ${result.panel}/install.sh | sh -s -- ${result.token} --host"`;
  return (
    <div>
      <form action={action} className="row">
        <select name="placement" defaultValue="machine" style={{ width: 260 }}>
          <option value="machine">This computer (macOS or Linux)</option>
          <option value="host">An always-on host (Docker)</option>
        </select>
        <button className="primary" disabled={pending}>{pending ? "Creating…" : "Create join command"}</button>
      </form>
      {result && (
        <>
          <p className="muted">Run this {result.placement === "machine" ? "in a terminal on that computer" : "on the host"}. It works once, within 30 minutes.</p>
          <pre className="question" style={{ userSelect: "all" }}>{result.placement === "machine" ? machine : host}</pre>
        </>
      )}
    </div>
  );
}
