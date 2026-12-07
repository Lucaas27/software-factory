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

## Developing

```sh
bun run typecheck
bun test
```
