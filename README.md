# software-factory

Turns GitHub issues into pull requests. Label an issue `factory` and a Claude Code (or Codex) agent works it on its own branch, on your computer or in an [Upstash Box](https://upstash.com/box). It reports each stage to a panel, asks questions on the issue, and opens a PR.

There are two parts:

- **The panel**, a small web app (on Vercel, your own server, or your computer). You set everything up from it, watch jobs, and answer the agents.
- **An orchestrator**, which claims issues and runs the agents. It runs on your computer, on an always-on host, or both.

Job state lives on GitHub: labels on issues and one hidden status comment per issue. Settings live in the panel. See [docs/spec.md](docs/spec.md) for the design.

## Quick start

You need a GitHub account and either a Vercel account or your own server ([self-hosting](#self-hosting-on-a-server-instead-of-vercel)). Setup takes about five minutes.

### 1. Deploy the panel

1. In Vercel, choose **Add New → Project** and import this repository.
2. Set **Root Directory** to `panel`. Vercel detects Next.js and Bun.
3. Under **Environment Variables**, add `FACTORY_OWNER_LOGINS` with your GitHub login. Use commas for more than one person. Only these people can set up and use the panel.
4. Deploy.
5. Create a free Supabase project and run `docs/supabase.sql` in its SQL editor. In Vercel, add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (a Secret key from Project Settings → API Keys, marked Sensitive). Add `SUPABASE_PUBLISHABLE_KEY` (the Publishable key, not secret) too, so wakes and live output arrive over Supabase Realtime instead of polling. The panel keeps its settings and runtime state there.
6. Redeploy so the panel picks up the store.

### 2. Open the panel and follow the setup

Open your deployment's URL. The setup page walks you through each step:

1. **Create the GitHub App.** One click sends you to GitHub with the App already filled in. You confirm it, then pick the repositories the factory may work in.
2. **Sign in** with GitHub.
3. **Add your Claude token** (optional). Run `claude setup-token` and paste the result, so jobs run on your Claude subscription. Add an **Upstash Box API key** too if you want jobs to run in a Box.
4. **Add an orchestrator.** The panel gives you a one-time command (it expires after 30 minutes):
   - **Your computer** (macOS or Linux):
     ```sh
     curl -fsSL https://<panel>/install.sh | sh -s -- <token>
     ```
     This installs Bun and Claude Code if they're missing, joins the factory, and starts the orchestrator as a login service. It also offers to run `claude setup-token` if the panel has no token.
   - **An always-on host:** the command is a `docker run` that you paste on the host. It restarts by itself.

Next, turn the repository on under **Repositories** (repositories are off until you do, so an App installed on all your repositories doesn't scan them all), then label an issue `factory` there. The orchestrator claims it, clones the repository, runs the agent in a fresh worktree, and moves the `factory:<stage>` labels as the agent reports. You can follow the job in the panel.

### Changing things later

Everything from setup lives in the panel's **Settings → Connections**:

- the Claude token and the Upstash Box key (replace or clear them);
- adding another orchestrator, or removing one;
- which repositories the App can reach, or starting over with a new App.

Orchestrators check in with the panel every five minutes, so a change there reaches every machine without editing files on it. A removed orchestrator stops at its next check-in.

Per-repository options are under **Repositories**: on or off, harness, where jobs run, and merge policy. Defaults are under **Settings**.

## Security

- Only the logins in `FACTORY_OWNER_LOGINS` can finish setup or sign in. Answers, approvals and new jobs are posted with your own GitHub token, so they show as yours on GitHub.
- Secrets live in the panel's Supabase table (sealed) and in a mode-600 file on each orchestrator (`~/.config/software-factory/`). They never reach the browser.
- A join command works once, within 30 minutes. Each orchestrator then holds its own key, which you can revoke in Settings.
- Factory commits are authored as you, with no AI attribution.
- Optionally, turn on Vercel Deployment Protection or an IP allowlist as a second gate.

## Self-hosting on a server (instead of Vercel)

One command runs everything on your own server, such as a VPS: the panel, an always-on orchestrator, and [Caddy](https://caddyserver.com) for HTTPS.

1. Point a domain's DNS (A or AAAA record) at the server, and open ports 80 and 443.
2. Install [Docker](https://docs.docker.com/engine/install/), clone this repository, and run:

   ```sh
   ./selfhost.sh
   ```

   The first time, it asks for the domain and your GitHub login and writes them to `.env`. Then it builds and starts everything. Caddy gets the HTTPS certificate by itself.
3. Open `https://<your domain>` and follow the same setup as above.

You don't need a join command: the orchestrator on the server joins the panel by itself when setup finishes. GitHub's webhooks go straight to it, so new issues are picked up right away. You can still add your computer as a second orchestrator from Settings.

Run `./selfhost.sh` again to update. The settings live in Docker volumes, so they survive updates. The panel stores its settings in a private file instead of Supabase, and the orchestrator keeps its checkouts and secrets in its own volume.

## Running from source

- **Panel:** run `bun install`, then `FACTORY_OWNER_LOGINS=<you> bun run panel` (http://localhost:4600). Settings go to `~/.config/software-factory/panel.json`. Anything other than localhost needs HTTPS, because the sign-in cookie is HTTPS-only.
- **Orchestrator:** after joining once, you can run `bun run orchestrator` from this repository instead of the downloaded bundle. Add `--once` for a single pass, or run `bun run install:orchestrator` to install it as a service. To use an existing checkout of a repository instead of the factory's own clone, add it under `checkouts` in `~/.config/software-factory/config.json` (see `config.example.json`).

## Developing

Bun 1.4.4 workspaces: `shared/`, `orchestrator/` and `panel/`.

```sh
bun install
bun run typecheck
bun test
```

Commits follow Conventional Commits. semantic-release cuts releases from `main`.

## Using Codex instead of Claude

Claude stays the default. To work a repo or a single issue with Codex, on the machine that runs the orchestrator:

1. `npm i -g @openai/codex`, then `codex login` and sign in with your ChatGPT account (the factory never sees the login).
2. Switch the harness: **Settings → Harness** for every repo, **Repositories → Harness** for one repo, or the `harness:codex` label on one issue.
3. Pick the model under **Settings → Models** (default `gpt-6.2-sol`).

Codex jobs run one at a time per login (`codexSlots` in the orchestrator config), wherever they run.

**Codex in an Upstash Box.** A Codex job placed on a Box (`runs-on:box`, or the Box executor in Settings) works the same way. The orchestrator copies its own `~/.codex/auth.json` (the ChatGPT login from `codex login`, or the `CODEX_HOME` it runs with) into the Box for the run, installs the Codex CLI there, and takes back whatever Codex refreshed when the run ends. The login is never stored in the panel or logged, and the copy in the Box is deleted when the run ends. The orchestrator machine still has to be logged in to Codex. Be aware that this puts your ChatGPT login on Upstash's infrastructure for the duration of each run; check that OpenAI's terms for your plan allow that.
