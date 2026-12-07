import { appJwt } from "@factory/orchestrator/github/app";
import { updateConfig, type PanelConfig } from "./config";

/**
 * The origin the GitHub App's sign-in callback was registered with. Factories set up before it
 * was recorded learn it once from the App itself (its homepage is the panel's address).
 */
export async function publicOrigin(c: PanelConfig, fallback: string): Promise<string> {
  if (c.publicUrl) return c.publicUrl;
  if (!c.app) return fallback;
  try {
    const res = await fetch("https://api.github.com/app", {
      headers: { authorization: `Bearer ${appJwt(c.app)}`, accept: "application/vnd.github+json", "user-agent": "software-factory-panel" },
      signal: AbortSignal.timeout(10_000),
    });
    const external = res.ok ? ((await res.json()) as { external_url?: string }).external_url : undefined;
    if (!external) return fallback;
    const origin = new URL(external).origin;
    await updateConfig((x) => void (x.publicUrl = origin));
    return origin;
  } catch {
    return fallback;
  }
}
