"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { appJwt, githubRequest } from "@factory/orchestrator/github/app";
import { requireOwner } from "@/lib/auth";
import { config, updateConfig } from "@/lib/config";
import { appGitHub } from "@/lib/github";
import { hashToken, JOIN_TTL_MS, newToken } from "@/lib/join";

// Settings that the setup wizard asks for once and Settings → Connections changes later.

const done = () => revalidatePath("/", "layout");

export async function saveControlRepo(form: FormData) {
  await requireOwner();
  const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/).parse(form.get("controlRepo"));
  if (!(await (await appGitHub()).repos()).some((r) => `${r.owner}/${r.repo}` === repo)) throw new Error(`the App can't reach ${repo}`);
  await updateConfig((c) => void (c.controlRepo = repo));
  done();
}

/** Saves or clears a secret; an empty field keeps the current value unless "clear" is ticked. */
async function saveSecret(form: FormData, key: "boxApiKey" | "claudeToken") {
  await requireOwner();
  const value = z.string().trim().max(4000).parse(form.get("value") ?? "");
  const clear = form.get("clear") === "on";
  await updateConfig((c) => {
    if (clear) c[key] = null;
    else if (value) c[key] = value;
  });
  done();
}
export const saveBoxKey = async (form: FormData) => saveSecret(form, "boxApiKey");
export const saveClaudeToken = async (form: FormData) => saveSecret(form, "claudeToken");

/** The always-on orchestrator's public URL; the App's webhook is pointed at it (or back at the panel). */
export async function saveOrchestratorUrl(form: FormData) {
  await requireOwner();
  const raw = z.string().trim().parse(form.get("orchestratorUrl") ?? "");
  const url = raw ? z.string().url().startsWith("https://").parse(raw.replace(/\/$/, "")) : null;
  const c = await config();
  const origin = await panelOrigin();
  await githubRequest(appJwt(c.app!), "PATCH", "/app/hook/config", { url: url ? `${url}/webhooks/github` : `${origin}/api/webhooks/github`, content_type: "json" });
  await updateConfig((x) => void (x.orchestratorUrl = url));
  done();
}

export type JoinResult = { token: string; panel: string; placement: "machine" | "host" } | null;

/** A one-time token and the command that joins a new orchestrator to this factory. */
export async function createJoin(_prev: JoinResult, form: FormData): Promise<JoinResult> {
  await requireOwner();
  const placement = z.enum(["machine", "host"]).parse(form.get("placement"));
  const token = newToken();
  await updateConfig((c) => {
    c.joins = [...c.joins.filter((j) => j.expiresAt > Date.now() && !j.usedAt), { hash: hashToken(token), expiresAt: Date.now() + JOIN_TTL_MS, placement, usedAt: null }];
  });
  return { token, panel: await panelOrigin(), placement };
}

/** Revokes an orchestrator's machine key; its next sync fails and it stops claiming work. */
export async function removeMachine(form: FormData) {
  await requireOwner();
  const id = z.string().uuid().parse(form.get("id"));
  await updateConfig((c) => void (c.machines = c.machines.filter((m) => m.id !== id)));
  done();
}

/** Forgets the GitHub App so the wizard can create a new one. The old App stays on GitHub until you delete it. */
export async function resetApp(form: FormData) {
  await requireOwner();
  if (form.get("confirm") !== "reset") throw new Error('type "reset" to confirm');
  await updateConfig((c) => {
    c.app = null;
    c.joins = [];
    c.machines = [];
  });
  redirect("/setup");
}

async function panelOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
