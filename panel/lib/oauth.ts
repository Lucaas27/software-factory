// GitHub App user sign-in. The token it returns acts as the owner, so answers, labels and new
// issues from the panel show as theirs on GitHub, and the orchestrator counts their replies.

export type TokenGrant = { token: string; tokenExpiresAt: number | null; refreshToken: string | null };

export async function exchange(params: Record<string, string>, now = Date.now()): Promise<TokenGrant> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string };
  if (!res.ok || !json.access_token) throw new Error(`GitHub sign-in failed: ${json.error ?? res.status}`);
  return { token: json.access_token, tokenExpiresAt: json.expires_in ? now + json.expires_in * 1000 : null, refreshToken: json.refresh_token ?? null };
}

export async function githubUser(token: string): Promise<{ login: string; id: number; avatar: string | null }> {
  const res = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "software-factory-panel" } });
  if (!res.ok) throw new Error(`GitHub /user answered ${res.status}`);
  const u = (await res.json()) as { login: string; id: number; avatar_url?: string };
  return { login: u.login, id: u.id, avatar: u.avatar_url ?? null };
}

/** Withdraws a user token we won't use, so a refused account leaves nothing usable behind. */
export async function revoke(app: { client_id: string; client_secret: string }, token: string): Promise<void> {
  await fetch(`https://api.github.com/applications/${app.client_id}/token`, {
    method: "DELETE",
    headers: { authorization: `Basic ${btoa(`${app.client_id}:${app.client_secret}`)}`, accept: "application/vnd.github+json", "user-agent": "software-factory-panel" },
    body: JSON.stringify({ access_token: token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}
