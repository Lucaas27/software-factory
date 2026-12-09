# software-factory

Turns GitHub issues into pull requests. Label an issue `factory` and a Claude Code agent (or Codex) works it on its own branch, on your computer or in an [Upstash Box](https://upstash.com/box). It reports each stage to a panel, asks questions on the issue, and opens a PR. The factory then merges the PR or hands it to you.

There are two parts:

- **The panel**, a Next.js web app. Deploy it to Vercel, run it on your own server, or run it locally. You set everything up from it, watch jobs, and answer the agents.
- **Orchestrators**, which claim issues and run the agents. One runs on your computer, on an always-on host, or both. Only one claims jobs at a time.

Job state lives on GitHub: labels on the issue and one hidden status comment per issue. Settings live in the panel. The design is in [docs/spec.md](docs/spec.md).

## Getting started

You need a GitHub account, a Claude subscription, and either a Vercel account or your own server. Setup takes about five minutes.

### 1. Deploy the panel on Vercel

1. In Vercel, choose **Add New → Project** and import this repository.
2. Set **Root Directory** to `panel`. Vercel detects Next.js and Bun.
3. Add the environment variable `FACTORY_OWNER_LOGINS` with your GitHub login. Use commas for more than one person. Only these logins can finish setup or sign in.
4. Create a free Supabase project and run `docs/supabase.sql` in its SQL editor. In Vercel, add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (a Secret key, marked Sensitive). Add `SUPABASE_PUBLISHABLE_KEY` too, so wakes and live output arrive over Supabase Realtime instead of polling. Supabase holds the settings, heartbeats, and leases; it is never the source of truth for jobs.
5. Deploy, then redeploy once so the panel picks up the store.

### 2. Follow the setup wizard

Open your deployment's URL and follow the steps:

1. **Create the GitHub App.** One click opens GitHub with the App already filled in. Confirm it, then pick the repositories the factory may work in.
2. **Sign in** with GitHub.
3. **Add your Claude token.** Run `claude setup-token` on any machine and paste the result, so jobs run on your Claude subscription.
4. **Add an orchestrator** (see below).

### 3. Join an orchestrator

The panel gives you a one-time join command that expires after 30 minutes.

- **Your Mac or Linux computer:**

  ```sh
  curl -fsSL https://<panel>/install.sh | sh -s -- <token>
  ```

  This installs Bun and Claude Code if they're missing, joins the factory, and starts the orchestrator as a login service (launchd on macOS, systemd on Linux).
- **An always-on host (a VPS or any container host):** the command is a `docker run` that you paste on the host. It restarts by itself. Its jobs run locally on that host or in Upstash Box.

### 4. Turn on a repository and label an issue

Repositories are off until you enable them under **Repositories**, so an App installed on every repository doesn't scan them all. Then add the `factory` label to an issue. The orchestrator claims it, prepares a worktree from `main`, runs the agent, and moves the `factory:<stage>` label as the agent reports. Follow it on the job page in the panel.

### Optional settings

- **Upstash Box API key** (Settings → Connections). Lets jobs run in a Box instead of on the orchestrator's machine. Use the Test connection button to check it.
- **Codex.** Runs on your ChatGPT login instead of Claude. See [Using Codex](#using-codex-instead-of-claude).
- **Other orchestrators.** Add or remove them in Settings → Connections. Changes reach every orchestrator at its next check-in, within five minutes, so you don't edit files on the machines.
- **Repository defaults.** Per-repository options (on or off, harness, where jobs run, merge policy, secrets, intake) are under **Repositories**. Global defaults are under **Settings**.

## Features

- **Board.** Jobs sit in one column per stage: queued, triage, investigating, implementing, verifying, waiting, PR, done, failed and stopped. Each column says what the factory does in that stage. Each card shows what the agent last said, the model it runs on, spend, executor and attempt. Finished columns have a **Clear** button that hides their finished jobs after a confirmation.
- **Job page.** The stage timeline, the agent and subagent tree, models, cost, evidence, screenshots, and a live view of what the agent says and runs, refreshed every few seconds.
- **Inbox.** Agent questions, answered inline with option cards (you choose, or ask for a plain explanation). Merge decisions with **Merge**, **Don't merge / send back**, or **Ask agent to explain**. Failures with **Retry**, and stops that couldn't be confirmed.
- **Per-stage models and reasoning effort.** Settings picks one model for everything, or one model per working stage, separately for Claude and Codex. Each stage also has a reasoning effort (defaults: triage low, investigating medium, implementing high, verifying medium). Repositories can override these, and an `effort:<level>` label sets every stage for one job.
- **Per-repo secrets.** Repositories → Secrets holds keys a job needs, such as a third-party API key. Values are write-only, sealed in the panel's store, and handed to the agent only for that repo. They are masked in the live view and on the issue. If an agent is missing a secret, it asks in the Inbox, where you add it and the job continues.
- **Ideas and the product manager.** The Ideas page is a chat with a product-manager agent about something you want built. When the scope is clear it proposes a backlog of issues in build order. **Create issues** files them without the `factory` label, so nothing builds until you press **Build** on one or **Build all**. **New project** creates a repository and starts the idea there.
- **Issue form.** A repository can get a `factory` issue form (a PR that adds `.github/ISSUE_TEMPLATE/factory.yml`), so new issues start with the right fields.
- **Repository intake.** A repository can opt in to queue every open issue, not only the labelled ones, 25 per tick, oldest first.
- **Setup recipe.** A `.factory/setup.json` on `main` tells the factory how to install dependencies and which checks to run. When you enable a repository without one, the factory files a job to write it.
- **Screenshots in the repo.** Screenshots of UI changes are committed to the repository's `factory-screenshots` branch and shown on the job page and in the PR comment. They never go into the PR's own branch.
- **Browser checks for UI changes.** When a change touches UI files, the agent must check it in a real browser (Playwright, with `bun run install:browser` to install it once) before it reports the PR. A UI change without a browser check is handed over, not merged.
- **Dependabot auto-merge.** A workflow squash-merges Dependabot PRs once CI passes on their head commit. Major version bumps wait for you, except GitHub Actions bumps, which are merged as well.
- **Branch cleanup.** When a factory PR merges, its branch is deleted, unless another open PR still uses it. A merged job's worktree or Box is removed right away.
- **Limits and spend.** Each attempt has a spend cap (default $20, set in Settings). A job that gets sent back too often is handed over instead of looping. The Spend page shows spend by day, repo, model and job.
- **Machines.** Each orchestrator's host, lease state, load, and in-flight jobs. Pause and resume one machine from here.

## How a job works

### The playbook

The agent's instructions are one file, [`playbooks/factory.md`](playbooks/factory.md). It is bundled into the orchestrator when it's built, so an update to the playbook reaches every orchestrator with its next self-update. It covers:

- **Standing rules:** report every stage before doing its work, never ask in the session (decide cheap choices and say so in the PR), never merge or push to the default branch, and give up as `failed` after three fix rounds.
- **Spend tokens carefully:** targeted reads, filtered command output, no needless subagents.
- **Names:** the branch `<type>/<issue>-<slug>`, Conventional Commit subjects, and no AI attribution.
- **Triage, investigating and implementing:** pick the change type, write numbered acceptance criteria from the issue, reproduce bugs first, and keep the change small.
- **Verifying:** run the repo's checks, check each acceptance criterion with evidence, and do a browser check for UI changes. An unmet criterion sends the work back to implementing (three rounds at most).
- **Repo notes:** `.factory/notes.md` is read at the start of every run and updated in the PR.
- **Pull request:** `Closes #<issue>`, an acceptance-criteria list, the assumptions made, and a structured assessment and decision for the owner.
- **Resumed runs and conflicts:** how to act on the owner's answer, merge `main` into a conflicting branch, and address requested changes.

Claude gets the playbook as its system prompt. Codex gets it at the start of its first message, and a resumed session doesn't repeat it. A repo can add its own `.factory/` files, such as the setup recipe (`.factory/setup.json`) and the notes, and the agent reads them along with the playbook.

### Stages and labels

Each stage is a label on the issue, and exactly one stage label is on a claimed issue at a time:

| Label | Meaning |
| --- | --- |
| `factory` | You asked for the job. Adding it starts the factory. |
| `factory:queued` | Claimed by an orchestrator, waiting to start. |
| `factory:triage` | Reading the issue and writing acceptance criteria. |
| `factory:investigating` | Reading the code the issue touches. |
| `factory:implementing` | Making the change on the job's branch. |
| `factory:verifying` | Running checks and testing each criterion. |
| `factory:waiting` | The agent needs a decision or a secret from you. |
| `factory:pr` | A PR is open and the factory is watching it. |
| `factory:done` | Merged. |
| `factory:failed` | Gave up, with the reason in a comment. |
| `factory:stopped` | Stopped by you. |

Tag labels steer a job, and the job's own tag beats the repo and Settings choice:

| Label | Values | Effect |
|---|---|---|
| `harness:<name>` | `claude`, `codex` | Which agent works the job. |
| `runs-on:<place>` | `local`, `box` | Run on the orchestrator's machine, or in an Upstash Box. |
| `model:<id>` | a model of that harness | One model for the whole job (the panel's dropdown ids). |
| `effort:<level>` | `low` … `max` (Codex: up to `xhigh`) | The reasoning effort for every stage. |

A tag the factory can't honour is ignored, and the job says why (a yellow "Tag ignored" on its card, and under Tags in the job view): an unknown value, a `model:` for the other harness, an effort Codex lacks, or two labels of one kind. Then the default applies. `merge:handover` always hands the PR to you. The panel's actions add `factory:merge-approved`, `factory:changes-requested` and `factory:retry`, and the orchestrator acts on them. The panel only writes labels and comments.

### Following a job on the board

The board has one column per stage, in the order above. A job moves as the agent calls `report_stage`, and the panel shows it within seconds. A quiet run is nudged after 30 minutes and fails 30 minutes later. Removing `factory` from an issue, or closing it, stops the job and labels it `factory:stopped`. Retry, or adding `factory` again, starts a new attempt on a new branch (with a suffix such as `-a2`), and the new attempt gets the notes from the earlier ones. The **Clear** button hides finished jobs in a column after you confirm.

### Merge and review

Each repository picks a merge mode in **Repositories**:

- **Off:** every PR is handed to you.
- **Trial:** handed to you, with a note of what the factory would have done.
- **Merge when confident:** merged by the factory when the agent is confident and all of these hold: checks are green on the PR's head commit, there are no conflicts, the head matches the commit the verification ran on, every acceptance criterion is met, and a UI change has screenshots.

Risky changes, such as database migrations, code that deletes stored data, and sign-in, permission, payment or billing code, are always handed over. Each handed-over PR shows a plain-words decision in the Inbox with a verdict (`safe`, `test_first` or `needs_changes`), what changes for users, the steps you need to take, what was verified and what wasn't, and the risk of merging or holding. You can then press **Merge**, **Don't merge / send back** with a note, or **Ask agent to explain**. A send-back goes to the same branch and the agent reports `pr` again.

After a merge the factory watches CI on the merge commit for 60 minutes. If it fails and nothing else has landed, the factory opens a revert PR, merges it, reopens the issue and marks the job failed. If other commits have landed, it comments and leaves the revert to you.

## Architecture

- **Panel (Vercel, your server, or local).** It reads and writes GitHub on your behalf, and keeps a snapshot of issues and comments in the Vercel Runtime Cache. Each snapshot entry is re-read from GitHub after 15 minutes, so a missed webhook heals. The GitHub App's private key stays server-side.
- **Supabase (optional but recommended on Vercel).** The panel's config store (settings, sealed secrets, the App's credentials), machine heartbeats, the claim lease, wake and update signals, live output, and spend history. Realtime broadcasts wakes and live output; polling is the fallback, so Realtime is never required. A self-hosted panel keeps its config in a private file instead.
- **Orchestrators.** Each one long-polls the panel for wakes, reads the settings, and claims issues it can run. It starts the agent with `claude -p` (or `codex exec`) and reads the agent's JSON output stream. The agent reports stages through a small `factory` MCP tool, and the orchestrator moves the labels and updates the status comment.
- **Executors.** A **local** run uses a git worktree on the orchestrator's machine. An **Upstash Box** run starts a Box for that job, clones the repository, and runs the agent there. The orchestrator still claims the job, reads the output, and does the PR work. Boxes are deleted when the PR closes or the job ends, and a sweep removes leftovers.
- **GitHub is the state.** Labels hold the trigger (`factory`), the stage (`factory:queued` … `factory:done`), and the tags (`runs-on:*`, `harness:*`, `model:*`, `effort:*`). One hidden status comment per issue holds what labels can't: the attempt, branch, executor, session id, stage timeline, spend, and check results. Webhooks wake the orchestrators within seconds. Polling every minute stays as the fallback.
- **Branches and commits.** Branches are `<type>/<issue>-<slug>`. Commits and PR titles follow Conventional Commits, and semantic-release cuts releases from `main`. Commits use your git identity, with no AI attribution.

## Security

- Only the logins in `FACTORY_OWNER_LOGINS` can finish setup or sign in. Answers, approvals and new jobs are posted with your own GitHub token, so they show as yours on GitHub.
- Secrets live in the panel's Supabase table (sealed) and in a mode-600 file on each orchestrator (`~/.config/software-factory/`). They never reach the browser.
- A join command works once, within 30 minutes. Each orchestrator then holds its own key, which you can revoke in Settings.
- Optionally, turn on Vercel Deployment Protection or an IP allowlist as a second gate.

## Self-hosting on a server (instead of Vercel)

One command runs the panel, an always-on orchestrator, and [Caddy](https://caddyserver.com) for HTTPS on your own server, such as a VPS:

1. Point a domain's DNS (A or AAAA record) at the server, and open ports 80 and 443.
2. Install [Docker](https://docs.docker.com/engine/install/), clone this repository, and run:

   ```sh
   ./selfhost.sh
   ```

   The first time, it asks for the domain and your GitHub login, writes them to `.env`, and starts everything. Caddy gets the HTTPS certificate by itself.
3. Open `https://<your domain>` and follow the setup wizard.

The orchestrator on the server joins the panel by itself, so you don't need a join command. Run `./selfhost.sh` again to update. Settings live in Docker volumes and survive updates.

## Running from source

- **Panel:** run `bun install`, then `FACTORY_OWNER_LOGINS=<you> bun run panel` (http://localhost:4600). Settings go to `~/.config/software-factory/panel.json`. Anything other than localhost needs HTTPS, because the sign-in cookie is HTTPS-only.
- **Orchestrator:** after joining once, run `bun run orchestrator` from this repository instead of the downloaded bundle. Add `--once` for a single pass, or run `bun run install:orchestrator` to install it as a service. To use an existing checkout of a repository, add it under `checkouts` in `~/.config/software-factory/config.json` (see `config.example.json`).

## Developing

Bun 1.4.4 workspaces: `shared/`, `orchestrator/` and `panel/`.

```sh
bun install
bun run typecheck
bun test
```

Commits follow Conventional Commits, and commitlint runs in CI. semantic-release cuts releases from `main`.

## Using Codex instead of Claude

Claude stays the default. To work a repo or a single issue with Codex, on the machine that runs the orchestrator:

1. `npm i -g @openai/codex`, then `codex login` and sign in with your ChatGPT account. The factory never sees the login.
2. Switch the harness: **Settings → Harness** for every repo, **Repositories → Harness** for one repo, or the `harness:codex` label on one issue.
3. Pick the model under **Settings → Models** (default `gpt-6.2-sol`).

Codex jobs run one at a time per login (`codexSlots` in the orchestrator config), wherever they run.

**Codex in an Upstash Box.** A Codex job placed on a Box works the same way. The orchestrator copies its own `~/.codex/auth.json` into the Box for the run, and takes back whatever Codex refreshed when the run ends. The copy in the Box is deleted when the run ends, and the login is never stored in the panel or logged. This puts your ChatGPT login on Upstash's infrastructure for the length of each run, so check that OpenAI's terms for your plan allow it.
