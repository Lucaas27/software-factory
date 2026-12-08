"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { config, updateConfig } from "@/lib/config";
import { forgetCached } from "@/lib/github";
import { hashToken, JOIN_TTL_MS, newToken } from "@/lib/join";

// Settings that the setup wizard asks for once and Settings → Connections changes later.

const done = () => {
  forgetCached();
  revalidatePath("/", "layout");
};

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

export type BoxTest = { ok: boolean; message: string } | null;

/** Asks Upstash Box to list this account's boxes with the saved key: a cheap check that the key works. */
export async function testBoxKey(_prev: BoxTest): Promise<BoxTest> {
  await requireOwner();
  const key = (await config()).boxApiKey;
  if (!key) return { ok: false, message: "Save a Box API key first." };
  try {
    const res = await fetch(`${process.env.UPSTASH_BOX_BASE_URL ?? "https://us-east-1.box.upstash.com"}/v2/box`, { headers: { "X-Box-Api-Key": key }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (res.ok) return { ok: true, message: "Connected: Upstash accepted the key." };
    if (res.status === 401 || res.status === 403) return { ok: false, message: "Upstash rejected the key. Check it in the Upstash console, Box → API keys." };
    return { ok: false, message: `Upstash answered ${res.status}.` };
  } catch {
    return { ok: false, message: "Couldn't reach Upstash Box. Try again in a moment." };
  }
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
