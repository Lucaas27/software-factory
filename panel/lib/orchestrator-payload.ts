import "server-only";
import { owners, type PanelConfig } from "@/lib/config";

/**
 * What an orchestrator needs to run, handed over when it joins and again on every sync, so a
 * change in Settings reaches every machine without anyone editing files there.
 */
export function orchestratorPayload(c: PanelConfig, placement: "machine" | "host") {
  const identity = c.ownerIdentity;
  return {
    placement,
    owners: owners(),
    controlRepo: c.controlRepo!,
    app: c.app!,
    gitIdentity: identity ? { name: identity.login, email: `${identity.id}+${identity.login}@users.noreply.github.com` } : null,
    secrets: {
      CLAUDE_CODE_OAUTH_TOKEN: c.claudeToken,
      UPSTASH_BOX_API_KEY: c.boxApiKey,
      GITHUB_WEBHOOK_SECRET: placement === "host" ? c.app!.webhook_secret : null,
    },
  };
}
