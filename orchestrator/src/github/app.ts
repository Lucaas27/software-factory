import { createHash, createSign } from "node:crypto";
import { z } from "zod";

export const GITHUB_API = process.env.GITHUB_API_URL ?? "https://api.github.com";

export const appFileSchema = z.object({
  id: z.number(),
  slug: z.string(),
  client_id: z.string(),
  client_secret: z.string(),
  webhook_secret: z.string().nullable(),
  pem: z.string(),
  installation_id: z.number().optional(),
});
export type AppFile = z.infer<typeof appFileSchema>;

const b64url = (input: string | Buffer) => Buffer.from(input).toString("base64url");

/** A 9-minute app JWT, back-dated 60 s for clock drift, as GitHub recommends. */
export function appJwt(app: Pick<AppFile, "id" | "pem">, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 600, iss: String(app.id) }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(app.pem).toString("base64url")}`;
}

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// GET answers kept with their ETag. Asking again with If-None-Match gets a 304 when nothing
// changed, and 304s don't count against the installation's 5,000 requests an hour.
const etags = new Map<string, { etag: string; text: string }>();
const ETAG_LIMIT = 2000;

export async function githubRequest(token: string, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  // Keyed by token too, so one identity never sees another's cached answer.
  const key = `${createHash("sha256").update(token).digest("base64url").slice(0, 16)} ${path}`;
  const cached = method === "GET" ? etags.get(key) : undefined;
  const res = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "software-factory",
      "x-github-api-version": "2022-11-28",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cached ? { "if-none-match": cached.etag } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (res.status === 304 && cached) return { status: 200, headers: res.headers, json: cached.text ? (JSON.parse(cached.text) as unknown) : null };
  if (!res.ok && res.status !== 304) throw new GitHubError(res.status, `GitHub ${method} ${path} answered ${res.status}: ${text.slice(0, 300)}`);
  const etag = res.headers.get("etag");
  if (method === "GET" && res.ok && etag) {
    if (etags.size >= ETAG_LIMIT) etags.delete(etags.keys().next().value!);
    etags.set(key, { etag, text });
  }
  return { status: res.status, headers: res.headers, json: text ? (JSON.parse(text) as unknown) : null };
}

type Cached = { token: string; expiresAt: number };
const tokens = new Map<number, Cached>();
const REFRESH_MARGIN_MS = 5 * 60_000;

/** An installation token, reused until five minutes before it expires. */
export async function installationToken(app: AppFile, installationId = app.installation_id, now = Date.now()): Promise<string> {
  if (!installationId) throw new Error("the GitHub App has no installation yet; run bun run setup:github-app");
  const cached = tokens.get(installationId);
  if (cached && cached.expiresAt - REFRESH_MARGIN_MS > now) return cached.token;
  const { json } = await githubRequest(appJwt(app, now), "POST", `/app/installations/${installationId}/access_tokens`);
  const parsed = z.object({ token: z.string(), expires_at: z.string() }).parse(json);
  tokens.set(installationId, { token: parsed.token, expiresAt: Date.parse(parsed.expires_at) });
  return parsed.token;
}
