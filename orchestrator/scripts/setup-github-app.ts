// Creates the factory's GitHub App from a manifest and records its installation.
//   bun run setup:github-app [--name software-factory-<you>] [--webhook-url https://host/webhooks/github] [--panel-url https://panel.example.com]
// Stores id, key, OAuth client and webhook secret in ~/.config/software-factory/github-app.json (mode 600).
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { GITHUB_APP_PATH } from "../src/config";
import { GITHUB_API, appFileSchema, appJwt, githubRequest, type AppFile } from "../src/github/app";
import { readAppFile } from "../src/github/app-file";

const { values: args } = parseArgs({
  options: {
    name: { type: "string" },
    "webhook-url": { type: "string" },
    "panel-url": { type: "string" },
    port: { type: "string", default: "4620" },
    "no-open": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});
if (!args.name) throw new Error("pass --name, a GitHub-wide unique app name such as software-factory-<you>");

const GITHUB = process.env.GITHUB_URL ?? "https://github.com";
const base = `http://localhost:${args.port}`;
let state: string | undefined = randomBytes(16).toString("hex");

const manifest = {
  name: args.name,
  url: "https://github.com/Lucaas27/software-factory",
  hook_attributes: args["webhook-url"] ? { url: args["webhook-url"], active: true } : { url: "https://example.invalid/webhooks/github", active: false },
  redirect_url: `${base}/callback`,
  setup_url: `${base}/installed`,
  callback_urls: args["panel-url"] ? [`${args["panel-url"].replace(/\/$/, "")}/api/auth/callback`, "http://localhost:4600/api/auth/callback"] : ["http://localhost:4600/api/auth/callback"],
  public: false,
  default_permissions: { metadata: "read", contents: "write", issues: "write", pull_requests: "write", checks: "read", statuses: "read", actions: "read" },
  default_events: ["issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_suite"],
};

const stored = () => (existsSync(GITHUB_APP_PATH) ? readAppFile() : undefined);

function store(app: AppFile) {
  const dir = dirname(GITHUB_APP_PATH);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.${basename(GITHUB_APP_PATH)}.${process.pid}.${randomBytes(4).toString("hex")}`);
  writeFileSync(temp, `${JSON.stringify(app, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(temp, GITHUB_APP_PATH);
}

const installUrl = (app: AppFile) => `${GITHUB}/apps/${app.slug}/installations/new`;
const existing = args.force ? undefined : stored();
if (existing?.installation_id) {
  console.log(`GitHub App ${existing.slug} (id ${existing.id}) already has installation ${existing.installation_id}; pass --force to register a new one`);
  process.exit(0);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const html = (body: string, status = 200) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>software-factory GitHub App</title>${body}`, { status, headers: { "content-type": "text/html; charset=utf-8" } });

const manifestPage = () =>
  html(`<form id="m" method="post" action="${escapeHtml(`${GITHUB}/settings/apps/new?state=${state}`)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<p>Sending the app manifest to GitHub. Click <b>Create GitHub App</b> there, then install it on the repos the factory may work in.</p>
<button>Continue to GitHub</button></form><script>document.getElementById("m").submit()</script>`);

async function callback(url: URL) {
  if (!state || url.searchParams.get("state") !== state) return new Response("state does not match", { status: 400 });
  const code = url.searchParams.get("code");
  if (!code) return new Response("missing code", { status: 400 });
  state = undefined;
  const res = await fetch(`${GITHUB_API}/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "user-agent": "software-factory" },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 201) return new Response(`GitHub answered ${res.status}; delete any half-made app under ${GITHUB}/settings/apps and run this again`, { status: 502 });
  const app = appFileSchema.omit({ installation_id: true }).parse(await res.json());
  store(app);
  console.log(`stored GitHub App ${app.slug} (id ${app.id}) in ${GITHUB_APP_PATH}`);
  return Response.redirect(installUrl(app), 302);
}

async function installed(url: URL) {
  const app = stored();
  const id = Number(url.searchParams.get("installation_id"));
  if (!app) return new Response("no app registered yet", { status: 409 });
  if (!Number.isInteger(id) || id <= 0) return new Response("missing installation_id", { status: 400 });
  const { json } = await githubRequest(appJwt(app), "GET", `/app/installations/${id}`);
  const installation = z.object({ app_id: z.number(), account: z.object({ login: z.string() }) }).parse(json);
  if (installation.app_id !== app.id) return new Response("that installation belongs to another app", { status: 400 });
  store({ ...app, installation_id: id });
  console.log(`recorded installation ${id} on ${installation.account.login}`);
  setTimeout(() => process.exit(0), 100);
  return html("<p>Installed. You can close this tab.</p>");
}

Bun.serve({
  port: Number(args.port),
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/") return existing && !args.force ? Response.redirect(installUrl(existing), 302) : manifestPage();
      if (url.pathname === "/callback") return await callback(url);
      if (url.pathname === "/installed") return await installed(url);
      return new Response("not found", { status: 404 });
    } catch (error) {
      console.log(`request to ${url.pathname} failed: ${(error as Error).message}`);
      return new Response("setup failed; see the terminal", { status: 500 });
    }
  },
});

console.log(`open ${base}/ to create the GitHub App`);
if (!args["no-open"]) execFile(process.platform === "darwin" ? "open" : "xdg-open", [`${base}/`], () => {});
