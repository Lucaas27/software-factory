# software-factory

Turns GitHub issues into pull requests. Label an issue `factory` and a Claude Code (or Codex) agent works it on its own branch, on your machine or in an [Upstash Box](https://upstash.com/box). It reports each stage to a panel, asks questions on the issue, and opens a PR.

See [docs/spec.md](docs/spec.md) for the design. This is work in progress; the milestones are listed there.

## Setup so far

1. Install [Bun](https://bun.sh) 1.4.4, then `bun install`.
2. Create the GitHub App (its name must be unique on GitHub):

   ```sh
   bun run setup:github-app --name software-factory-<you> [--webhook-url https://<host>/webhooks/github] [--panel-url https://<panel>]
   ```

   Pass `--webhook-url` only when the orchestrator runs on an always-on host. Install the app on the repos the factory may work in.
3. Copy `config.example.json` to `~/.config/software-factory/config.json` and edit it.
4. Secrets go in the environment: `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`), `UPSTASH_BOX_API_KEY` for Box jobs, `GITHUB_WEBHOOK_SECRET` on an always-on host.

## Run the orchestrator

- **On your machine:** add each repo you want worked locally under `checkouts` in the config, then run `bun run orchestrator` (or `bun run orchestrator -- --once` for a single pass). To keep it running, `bun run install:orchestrator` installs a launchd (macOS) or systemd (Linux) user service that reads secrets from `~/.config/software-factory/orchestrator.env`.
- **On an always-on host:** build the `Dockerfile`, mount your config directory at `/config`, set `placement` to `host`, and pass `GITHUB_WEBHOOK_SECRET` and `CLAUDE_CODE_OAUTH_TOKEN` as env vars. Point the GitHub App's webhook at `https://<host>/webhooks/github` (port 4610).

Label an issue `factory` in a repo the App is installed on. The orchestrator claims it, runs Claude Code in a fresh worktree with the playbook in `playbooks/factory.md`, and moves the `factory:<stage>` labels as the agent reports.

## The panel

A Next.js app in `panel/` that reads and writes only GitHub, so it works wherever the orchestrator runs. Run it locally with `bun run panel` (http://localhost:4600), or deploy it to Vercel:

1. Create the GitHub App with `--panel-url https://<your-panel>` so its OAuth callback is registered (or add `https://<your-panel>/api/auth/callback` under the App's settings → Callback URL).
2. Import this repo in Vercel with **Root Directory** `panel`. Vercel detects Next.js and Bun.
3. Add these Production environment variables, each marked **Sensitive**:

   | Variable | Value |
   | --- | --- |
   | `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_INSTALLATION_ID` | from `~/.config/software-factory/github-app.json` (`id`, `slug`, `installation_id`) |
   | `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | `client_id`, `client_secret` from the same file |
   | `GITHUB_APP_PRIVATE_KEY` | `pem` from the same file |
   | `SESSION_SECRET` | `openssl rand -base64 32` |
   | `FACTORY_OWNER_LOGINS` | your GitHub login, comma-separated if more than one |
   | `FACTORY_CONTROL_REPO` | the same `controlRepo` as the orchestrator config |

4. Don't give Preview deployments these variables, so previews can't act. Optionally turn on Vercel Deployment Protection or a firewall IP allowlist for a second gate.

Only the logins in `FACTORY_OWNER_LOGINS` can sign in. Answers, approvals, retries and new jobs are posted with your own GitHub token, so they show as yours on GitHub.

## Developing

```sh
bun run typecheck
bun test
```
