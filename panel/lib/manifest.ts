// The GitHub App the wizard creates: permissions the factory needs, sign-in callback on this
// panel, and a webhook that points at the panel (which drops it) until an always-on orchestrator gives its URL.
// Administration (write) lets the owner create a repo for a new project from the Ideas page.

export function appManifest(origin: string, owner: string, webhookUrl: string | null) {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    name: `software-factory-${owner}-${suffix}`.slice(0, 34),
    url: origin,
    hook_attributes: { url: webhookUrl ?? `${origin}/api/webhooks/github`, active: true },
    redirect_url: `${origin}/api/setup/app-created`,
    setup_url: `${origin}/api/setup/installed`,
    callback_urls: [`${origin}/api/auth/callback`],
    public: false,
    default_permissions: { metadata: "read", administration: "write", contents: "write", issues: "write", pull_requests: "write", checks: "read", statuses: "read", actions: "read", workflows: "write" },
    default_events: ["issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_suite"],
  };
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
