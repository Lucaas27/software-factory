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

## Developing

```sh
bun run typecheck
bun test
```
