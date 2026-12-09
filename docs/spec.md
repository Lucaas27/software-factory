# Software factory: design spec

Status: draft v2 for Lucas's review (2026-12-07). Target repo: `Lucaas27/software-factory` (private).

The factory turns GitHub issues into pull requests. You label an issue `factory` and a Claude Code agent (or Codex) works it on its own branch, either on your machine or in an Upstash Box. It reports each stage to a panel you watch, asks questions on the issue, and opens a PR. Then the factory merges the PR or hands it to you.

It keeps every feature of [marshal-factory](https://github.com/ski043/marshal-factory) and swaps its outside services like this:

| marshal-factory | This factory | Why |
| --- | --- | --- |
| Linear issues | GitHub Issues | You asked for it, and GitHub is needed anyway |
| T3 Code (agent threads) | Claude Code CLI run directly (`claude -p --output-format stream-json`, resumed with `--resume`) | Drops a whole app. We get the same start, message, stop and usage controls |
| Modal sandboxes | Upstash Box, or your own machine | You asked for it |
| Neon Postgres + Realtime | Job state lives on GitHub: issue labels and one hidden status comment per issue. Settings live in the panel's config store; heartbeats and the claim lease in its Runtime Cache. The panel reads a snapshot kept current by GitHub's webhooks (a cache, re-read from GitHub every 15 minutes) | No database to host |
| Neon Auth | GitHub sign-in through the factory's own GitHub App, limited to an allowlist of logins | GitHub is already there |
| Neon Function (ingest) | Agent progress read straight from the agent's output stream. Webhooks go to the orchestrator when it is reachable | No separate function to deploy |
| Vercel (panel) | Kept: a Next.js panel you deploy to Vercel or run locally | You asked for a hosted panel |
| Slack | GitHub notifications (the factory @mentions you on the issue) plus the panel inbox and browser notifications | Questions and answers live on the issue |
| Runner on a Mac only | Orchestrator runs on your machine (launchd/systemd) or an always-on host (Dockerfile), chosen per install | You choose, as in marshal-factory |
| PStack plugin playbooks | A self-contained factory playbook in this repo | One less plugin to pin |

Outside services that remain: GitHub, Vercel (optional, for the hosted panel), Upstash Box (optional), your Claude subscription, and optionally your ChatGPT subscription for Codex.

## How a job flows

1. You add the `factory` label to an issue, or file one from the panel.
2. The orchestrator sees it within a second: GitHub's webhook goes to the panel (or to the `github-webhook` Supabase Edge Function, which wakes the machines itself and relays the delivery to the panel, so a Vercel outage or firewall can't stop wakes), which wakes every joined orchestrator through a long-poll (`/api/orchestrator/wait`), so this works on a laptop with no public address. With Supabase the panel also broadcasts each wake on Supabase Realtime (a public broadcast topic whose name the panel derives from its secret key; only a number travels on it), and the orchestrator, told where to listen in the wait answer, reacts within a second and asks the wait route only every 2 minutes while subscribed (every 25 s otherwise, on Vercel). Polling every 60 s stays as the fallback. It claims the issue: it adds `factory:queued`, posts the status comment, and assigns you. An issue with dependencies waits unclaimed until each is closed (a merged PR closes its issue): the ones named on a `Depends on:` or `Blocked by` line of its body (`#12`, `owner/repo#12` or an issue URL, on the line or in a list under it), and GitHub's own "Blocked by" links. A dependency the factory can't read counts as open. The orchestrator's tick log lists what each blocked issue waits for.
3. It picks an executor: `runs-on:local` or `runs-on:box` label, else the repo default, else the global setting.
4. The executor prepares a workspace from `origin/main` and starts `claude -p` with the factory playbook and the issue (text plus downloaded images). Output goes to a JSONL file that the orchestrator tails. A restart of the orchestrator loses nothing.
5. The agent reports stages through a small `factory` MCP tool (`report_stage`). The orchestrator sees each call in the stream. It moves the stage label (`factory:triage` → `investigating` → `implementing` → `verifying` → `pr`), updates the status comment, and the panel picks the change up within a few seconds. Triage writes numbered acceptance criteria from the issue. Verifying runs the checks, then checks each criterion with evidence; an unmet criterion sends the job back to `implementing` (up to three rounds, then the agent opens the PR and recommends handover). The panel counts these rounds on the card.
6. If the agent needs a decision, it reports `waiting` with a question. The orchestrator posts the question as an issue comment that @mentions you, labels `factory:waiting`, and pauses the Box. Your reply, on GitHub or in the panel inbox (which posts the comment as you), resumes the same Claude session. If every reply since the question only asks for information (a plain question, or a request to explain, with no decision or change in it, checked conservatively by `orchestrator/src/questions.ts`), the same session answers it at once and the job stays `factory:waiting`, with no implementing or verifying run. Any other reply counts as a change or decision: the job goes to triage and the work continues.
7. At `pr` the agent has pushed the branch and opened the PR with its merge assessment and evidence. The factory then applies the repo's merge mode (below). It moves the issue to `factory:done` on merge and cleans up the workspace or deletes the Box.
8. If the agent gives up, or stays stuck after one nudge, the job gets `factory:failed` with the reason in a comment. Re-adding `factory`, or pressing Retry in the panel, starts a new attempt.

## State in labels

Labels hold everything a person needs to see and filter by. One factory-owned comment per issue holds what labels can't, such as the session id, in a hidden JSON block. Settings and repo merge modes live in the panel's config store (a Supabase table on Vercel, see `docs/supabase.sql`, or a file when self-hosted), next to the App's credentials. Joined orchestrators read them from the panel, and report their heartbeat and claim lease to it; those live as expiring rows in the same table, with the wake-up number and the "Update now" time (the Runtime Cache when Supabase isn't configured), since losing one only means a machine looks offline until its next beat. An orchestrator run without a panel falls back to a pinned **Factory control** issue in the repo named by `controlRepo` in its config. Factories set up before this change had a control repo chosen in setup; the first time their panel reads settings, it copies them from that issue and closes it.

- Trigger: `factory`.
- Stage (exactly one at a time): `factory:queued`, `factory:triage`, `factory:investigating`, `factory:implementing`, `factory:verifying`, `factory:waiting`, `factory:pr`, `factory:done`, `factory:failed`, `factory:stopped`.
- Tags: `runs-on:local|box`, `harness:claude|codex`, `model:<id>` (must be a model of that harness), `effort:<level>`, and `merge:handover` (never auto-merge this one). A tag beats the repo and Settings choice; an unknown or mismatched tag is ignored and named in the job's `tagNotes`.
- Panel actions: `factory:merge-approved`, `factory:changes-requested`, `factory:retry`. The panel only writes labels and comments, and the orchestrator acts on them.
- Status comment JSON: attempt number, branch, executor, harness and model, Box id or snapshot id, session id, PR number, stage timeline, agent and subagent tree, spend and tokens per attempt, verified head SHA and check results, merge assessment and screenshot links. A comment holds up to 65,536 characters, which is plenty for a compact timeline. Full transcripts stay with the orchestrator; with Supabase, a local run's finished output files (each segment's JSONL and stderr, and the setup log) are also gzipped, with known secret values masked, and kept in the panel's Storage bucket for 30 days, listed on the job page. Runs in a Box keep theirs in the Box.

Stopping a job: remove `factory`, or close the issue. The orchestrator interrupts the Claude process, waits for it to settle, and labels `factory:stopped`.

## Branches and commits (semantic release)

- The agent decides the change type at triage. The branch is `<type>/<issue>-<slug>`, for example `feat/42-export-csv` or `fix/57-safari-export-button`. Types follow Conventional Commits: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`.
- A retry gets a suffix: `fix/57-safari-export-button-a2`.
- Every commit follows Conventional Commits, with `Refs #42` in the footer. The PR title is a Conventional Commit subject, and the body says `Closes #42`, so a squash merge produces one clean release commit. Breaking changes use `!` and a `BREAKING CHANGE:` footer.
- The factory checks the branch name, commit subjects and PR title before it accepts `pr`, and sends the agent back to fix them if they don't follow the rules.
- **No AI attribution.** Commits are authored with your git identity (`gitIdentity` in the config). Claude Code runs with attribution turned off (`attribution: { commit: "", pr: "" }`), and Codex is told the same in the playbook. The factory refuses a PR whose commits or body still carry an AI co-author trailer or "Generated with" footer.
- This repo itself uses semantic-release, commitlint and a GitHub Actions release workflow.

## Orchestrator placement

You choose where the orchestrator runs at install time, as in marshal-factory:

- **Your machine:** `bun scripts/install-orchestrator.ts` installs a launchd (macOS) or systemd (Linux) service. It polls GitHub every 60 s and can run jobs locally or in Upstash Box.
- **Always-on host:** the same code in a Docker image, on any VPS or container host. It is woken by the panel like any other orchestrator (self-hosted compose installs can also take webhooks directly) and runs jobs in Upstash Box, or locally on that host.

Only one orchestrator claims jobs at a time. It holds a lease in the panel that it renews with its heartbeat, so a second install waits as a standby. Each machine still runs the jobs it claimed, since their agents and output live there; other machines leave them alone and don't count them toward their limit. If a machine is removed in Settings, its jobs wait for it to join again (it then applies what its agents finished). Retrying such a job from the panel has the leader stop it and claim a new attempt, and the old machine stops that agent if it ever joins again.

## Harnesses and executors

Two harnesses, both driven by their CLI with your subscription:

- **Claude Code** (default): `claude -p --output-format stream-json`, resumed with `--resume <session>`. Auth via `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`. Runs are kept apart from the owner's personal Claude setup (`--strict-mcp-config --setting-sources project,local`): they get the factory's MCP server plus Stitch, copied from the owner's Claude config, and none of their plugins, subagents, hooks or user CLAUDE.md.
- **Codex** (optional, `harness:codex` or as a repo/global default; built): `codex exec --json`, resumed with `codex exec resume <thread id>`. Auth is the owner's own ChatGPT login (`codex login` on the machine that runs the job); the factory never reads or stores it, and refuses to start a Codex job on a machine that isn't logged in (`codex login status`). Runs get `--ignore-user-config --ignore-rules` (the login still comes from `CODEX_HOME`), the factory MCP server through `-c mcp_servers.factory.*`, no sandbox (the worktree is the sandbox, as with Claude's bypassPermissions) and Codex's own commit/PR attribution off. The playbook goes in the first message. Codex also runs in a Box (see the Box section). The default model is `gpt-6.2-sol`; spend is token usage at API list prices. One login is one slot: `codexSlots` (default 1) caps Codex jobs running at once on a machine, and a job over the cap stays queued while Claude jobs go ahead. The product manager always uses Claude.
Two executors share one interface: prepare workspace, start run, tail output, send message (resume), interrupt, sleep, wake, read file, clean up.

- **Local.** A git worktree of the repo on the attempt branch, on the orchestrator's machine. The agent uses that machine's logins, git and `gh`.
- **Upstash Box (built, untested against the live service).** A Box is a place an orchestrator sends a job's agent to run, never an orchestrator: the orchestrator on your machine or host still claims the job, reads the agent's output and does the PR work. Chosen by `runs-on:box`, the repo's setting or the global one, with the API key in Settings → Connections (with a Test connection button). One Box per job (`factory-<repo>-<n>-a<attempt>`). The orchestrator installs Claude Code and bun in it, clones the repo with a short-lived GitHub App token kept fresh in a file that git and a `gh` shim read, and starts `claude -p` as a detached process writing JSONL to files in the Box; it reads them on from saved offsets (kept on the orchestrator), so a restart of either side loses nothing. The agent signs in with the Claude token from Settings (`CLAUDE_CODE_OAUTH_TOKEN`), not a managed harness. Per-repo secrets are written to a 0600 env file in the Box at every launch and resume and masked as for local runs. A Codex job in a Box (same arguments as locally, Codex installed in the Box with npm) signs in with a copy of the orchestrator's own `auth.json` from `CODEX_HOME`, written 0600 into a Box-private CODEX_HOME at every launch and resume. Codex rotates the refresh token, so the copy is read back every 5 minutes while the run goes on and when it ends (and before the Box is deleted) and replaces the machine's file, but only if the machine's file is unchanged since the copy and the Box's `last_refresh` is not older; otherwise it is dropped with a logged warning. The copy in the Box is removed when the run ends. The login is never stored in the panel and never logged. A Codex job is refused before a Box is created when the machine has no login (or `CODEX_API_KEY`). `codexSlots` still serialises Codex runs per orchestrator, so one login is never refreshed by two runs at once. The Box id is in the status comment and linked from the run detail. Not built yet: warm per-repo snapshots, snapshot-on-idle, built-in Chromium screenshots, and `box.maxParallel`; a Box that Upstash pauses is woken on the next orchestrator call.
- Concurrency limits: `maxInFlight` overall (default 4; the panel's "Jobs at once" setting overrides it for every orchestrator) and `box.maxParallel` (default 4; the free plan allows 10 Boxes).

## Panel

A Next.js app in `panel/`. Deploy it to Vercel, or run it locally with `bun panel`. It reads and writes only GitHub, so it works the same wherever the orchestrator runs.

Security on Vercel:

- **Sign-in.** GitHub OAuth through the factory's GitHub App. Only logins in `FACTORY_OWNER_LOGINS` (you) get in, and everyone else gets a 403. Sessions are encrypted, httpOnly, SameSite=Lax cookies with a 7-day lifetime.
- **Every request checked.** Middleware guards every page and API route. Each server action checks the session again and verifies the origin against CSRF.
- **Secrets stay server-side.** The GitHub App private key and the OAuth secret live in Vercel as Sensitive env vars. They are used only server-side to mint 1-hour installation tokens, and nothing secret reaches the browser.
- **Narrow permissions.** The App gets only issues, pull requests, contents and checks, on the repos you pick, plus Administration so the owner can create a repo for a new project from the Ideas page (the panel's user token creates it, never the orchestrator).
- **Optional extra gates.** Vercel Deployment Protection, and an IP allowlist through the Vercel firewall.
- **Previews.** Preview deployments get no secrets, so they can't act.

Live updates: the panel re-renders every 20 s while a tab is open. It reads issues and comments from a snapshot in the Vercel Runtime Cache (in memory elsewhere) that the webhook route updates from each delivery's payload, so page views spend almost none of the App's GitHub quota. Each snapshot entry is re-read from GitHub once it is 15 minutes old, so a missed webhook heals. The panel's own writes update the snapshot directly.

- **Models:** Settings picks one model for everything, or a model per working stage (triage, investigating, implementing, verifying), from dropdowns, separately for Claude Code and for Codex (`stageModels` and `codexStageModels`). The choice is copied into the job's status comment at claim (`stageModels`). When the agent reports a stage whose model differs from the one it runs on, the `report_stage` tool tells it to end its turn, and the orchestrator resumes the same session with `--model` set to that stage's model, once per stage. A `model:<id>` label means one model for the whole job.
- **Jobs:** board or list by stage, in the original marshal-factory layout (rail sidebar, stats strip, one column per stage). Each column says what the factory does in that stage; each card shows what the agent last said it was doing, the model it runs on now, spend, executor and attempt. Run detail shows the stage timeline, agent and subagent tree, models, cost, evidence, screenshots and audit log, with a full-view mode. A live view lists what the agent says and each tool it runs (commands, files, searches), refreshed every 3 s: the owning machine sends these lines to the panel, which keeps the last 300 per attempt for a week (Supabase, else its Runtime Cache). With Supabase each batch the machine sends is also broadcast on Realtime, so an open job page shows it at once and re-reads the list only every 30 s. Tokens that look like credentials are redacted before they leave the machine.
- **Inbox:** questions (answer inline), PRs handed over (a plain-words merge decision with Merge, Don't merge / send back, Ask agent to explain), failures (Retry with a note), stops that couldn't be confirmed (Retry stop, Dismiss).
- **New job:** title, description and images. It files the GitHub issue with the `factory` label and the chosen overrides.
- **Repositories:** repos the GitHub App can reach, onboarding state, default executor and model, merge mode, Require Bugbot review.
- **Settings:** default model and executor, limits, notifications.
- **Machines:** each orchestrator's host and lease state, with load and in-flight jobs (from heartbeats in the panel), and live Boxes.
- **Spend limits:** each attempt has a spend limit (Settings, default $20, 0 for none) copied into its status at claim. When the attempt's API-equivalent cost reaches it, the orchestrator stops the agent and fails the job with the reason. The factory sends a job back at most 3 times for PR-rule problems, 3 times for merge conflicts and 3 times from verifying to implementing, then hands it over. The agent doesn't wait for CI: the orchestrator watches the checks and sends a red run back at most twice, once per head commit. Every stage runs on Sonnet unless Settings pick another model.
- **Updates:** an orchestrator installed from the panel (`bin/orchestrator.js` with `mcp-server.js` beside it) updates itself. The long-poll answer carries the build the panel serves (a hash of both files). When it differs, the orchestrator downloads both with its machine key, checks the hash, swaps them in and exits, and launchd or systemd starts the new one. It waits until no agent is running, unless the owner pressed **Update now** in Machines after it started. Agents run detached, so a running job is picked up again. Docker and source runs don't self-update.
- **Other activity:** Claude Code sessions in factory repos that report no factory stage.

## Ideas and the product manager

The **Ideas** page is a chat with a product manager agent about something you want built. An idea is an issue labelled `factory:idea` in an enabled repo, and the conversation is its comments, so it can also continue on GitHub. When the owner has the last word, the leading orchestrator runs the PM once (`claude -p` on the default Claude model, or `stageModels.pm`) in a read-only worktree of the repo: it can read and search files and nothing else. Its reply is posted as a comment. When the scope is clear, or the owner asks, the reply includes a proposed backlog: issues in build order, each with a Conventional Commit type and numbered acceptance criteria. **Create issues** files them as the owner with `factory:backlog` and "Part of #idea", without `factory`, so nothing builds until the owner presses **Build** on one or **Build all**. A hidden marker on the idea records which issues were created, so pressing twice does nothing.

**New projects.** An idea can start before there's any code. **New project** on the Ideas page creates the repo as the owner, in the account the App is installed on (with a README, so there's a default branch to build from), adds it to the installation when that covers selected repos only, enables it, and opens the idea there. A repo made by hand works too: when it has no commits the PM runs in an empty folder, and when it has only a README, licence, ignore files or `.github`, it's told the project is new. It then agrees the stack before proposing anything, and the backlog starts with a scaffold issue (stack, README, lint, a test runner, CI on pull requests) before the first end-to-end slice. Creating the backlog in a repo with no commits first adds a README to the default branch, so the scaffold job has a branch to start from.

## Repo onboarding

Same as marshal-factory. If `main` has `.factory/setup.json` (setup commands, checks, secret names), the factory uses it.

```json
{
  "setup": ["bash scripts/factory-setup.sh"],
  "path": ["~/.cache/factory/flutter-3.50.1/bin"],
  "checks": ["flutter analyze", { "name": "tests", "run": "flutter test" }]
}
```

- `setup` runs in the job's workspace (the worktree on a machine, the clone in a Box) before the agent starts, one command after another in one `bash` with `set -e`. The first failing command fails the job's start with the output's tail. It gets no repo secrets. It must be idempotent and leave tracked files alone; install toolchains under `$HOME` so the next job on that machine (or a resume in the same Box) finds them. A machine gives it 20 minutes; a Box 9, under the Box API's 10-minute request limit.
- `path` entries (a leading `~` or `$HOME` is the home directory) go in front of `PATH` for the setup commands, the agent and the `verify` checks, so a toolchain `setup` installed is found without a login shell.
- `checks` are what `verify` runs. Otherwise, when the owner enables the repo in the panel (Repositories), the panel files a `factory` job titled `chore: add factory setup recipe` that writes it, so its PR goes through the normal pipeline. It is filed once per repo (never again after it was closed), and not for a repo with no commits yet. Secret values come from the panel (see Repo secrets below). For Box mode the factory builds a warm snapshot with the repo cloned and set up, and rebuilds it when the recipe or a lockfile changes on `main`.

## Repo secrets

Jobs sometimes need a key the repo doesn't hold, such as a third-party API. **Repositories › Secrets** (and the Inbox, below) sets them per repo.

- **Stored** in the panel's config store (`repoSecrets`), each value sealed with AES-256-GCM under a key derived from `FACTORY_SECRETS_KEY` when set, else from the store's session key. Values are write-only: pages show names and "set", and a value can be replaced or removed, never read back. Names are `UPPER_SNAKE`; names that steer the machine, git, GitHub or the agent tools (`PATH`, `NODE_OPTIONS`, `GITHUB_*`, `CLAUDE_*`, `FACTORY_*`, and so on) are refused.
- **Delivered** per repo, on demand. A joined orchestrator asks `/api/orchestrator/secrets?repo=owner/name` (machine key) each time it starts or resumes an agent for that repo; the panel answers only for enabled repos. The values go into that agent's environment, are held in memory, and are never written to a file, the config, the run's `mcp.json` or the status comment. The `verify` tool's MCP server doesn't get them. An orchestrator run without a panel has no repo secrets.
- **Told to the agent** by name only (first message), with the playbook rule to read them from the environment, never print or commit them, and to list a new variable's name in `.env.example`.
- **Masked.** The live view, the agent's summaries and questions, and the issue comments made from them have every secret value replaced with `[redacted]` (plain, URL-encoded and JSON-escaped forms). A PR whose title, body or commit messages contain a value is sent back to the agent like any other PR-rule problem. Not covered: files the agent commits and screenshots, which the playbook forbids, and the run's own output files on the machine.
- **Missing secret.** The agent reports `waiting` with `needsSecrets` (names) and a question. The issue comment names the variables and says to add them in the panel; the Inbox card shows a password field for each. Submitting stores them and posts "Added `NAME`. Continue." as the owner, which resumes the same session with the values in its environment. Answering in words instead also resumes it.
- **`.env.example`.** *Check .env.example* on a repo lists the variables in its `.env.example` (or `.env.sample`) that aren't set yet.

## Merge decisions

Per repo: **Off** (always hand over), **Trial** (hand over, but record what it would have done), or **Merge when confident**. A confident PR is merged only when all of these hold:

- Checks are green at the PR head.
- There are no conflicts.
- The head SHA matches the one `factory-verify` reported evidence for.
- Every acceptance criterion in the agent's assessment is met.
- There are no open Bugbot findings, when that is required.
- A PR that changes UI files has screenshots.

At `pr` the agent fills a structured `decision` (verdict `safe` / `test_first` / `needs_changes`, what changed, the owner's steps, verified, unverified, risk if merged or held, why); the panel renders it, and assessments stored without one are shown through a fallback built from their free text. An owner's **Merge** (`factory:merge-approved`) merges in any mode once checks are green and there are no conflicts. **Don't merge / send back** and **Ask agent to explain** (`factory:changes-requested`, the latter with a canned note) sends the owner's note back to the agent, which pushes to the same branch and reports `pr` again. A merge or close done by hand on GitHub finishes or stops the job. In trial mode, and when confident mode hands over, the factory comments once per head commit with what it would have done and why. Evidence comes from the factory MCP server's `verify` tool, which runs the recipe's checks at `HEAD` in the agent's workspace. The orchestrator accepts a result only when it answers one of the agent's own `verify` calls in the stream, so text the agent prints doesn't count. Screenshots the agent lists at `pr` go to the panel's private Supabase Storage bucket when it has one: the machine gets a signed upload URL from the panel (`/api/orchestrator/files`, machine key; it never holds the Supabase key), the job page shows them through five-minute signed URLs, the PR comment lists them with a link to the job page, and each file is deleted 30 days after upload. Without Storage, or when an upload fails, they are committed to a `factory-screenshots` branch (GitHub has no upload API) and shown inline in a PR comment and on the job page. A PR with no CI checks at all is handed over.

After a merge, the factory watches CI on the merge commit for 60 minutes. If it fails and nothing landed on top, the factory opens a revert PR, merges it, reopens the issue and marks it failed. If other commits landed, it comments and leaves the revert to you. When `main` moves and a PR conflicts, the factory sends the agent back to merge `main`.

## Watchdog, retries, cleanup, spend

These carry over from marshal-factory:

- A quiet run is nudged after 30 minutes and fails 30 minutes after that.
- **Usage limits.** When the Claude plan's usage limit stops a run (a rejected `rate_limit_event`, or a limit error in the result), the job keeps its stage and session, gets `pausedUntil` (the reset time, or 30 minutes), and a note on the issue. Until then the leader starts no PM turns and claims no new jobs; afterwards it continues the same session instead of failing the job and starting over. A PM turn stopped by the limit posts nothing and waits too.
- A run whose process died without a result (crash, restart, shutdown) is continued once in its session, sharing the nudge allowance, before the job fails.
- The PM continues its last session on an idea (`pm-session` marker on its reply) with only the owner's new messages, so it doesn't read the repo again each turn; if that session is gone it starts fresh with the whole conversation.
- A retry runs on a new branch with an optional note. It also gets what earlier attempts did (kept in the status comment's `history`, last three): how each ended and why, its branch and PR, the stages it reported and any unmet acceptance criteria. The agent starts fresh from the default branch but can fetch the old branch to reuse what worked.
- **Repo memory.** `.factory/notes.md` in each repo holds what factory runs learned: how to install, run, test and build, conventions and traps. Every run reads it first and updates it in its PR (one `docs(factory)` commit, under 100 lines), so it only grows from merged work and the owner can edit it like any file.
- A merged job's worktree or Box goes right away, and a failed job's after 3 days. Unpushed commits are pushed to `factory-salvage/<branch>` first.
- Spend comes from token usage in the agent's stream output (Claude's `total_cost_usd`, and Codex tokens priced like marshal-factory does). On a subscription that is the API-equivalent value, shown for reference.
- The status comment keeps spend per attempt and per UTC day (`spendDays`); each PM reply notes its cost in a hidden marker. The **Spend** page adds these up from GitHub. With Supabase configured it also saves each job's and idea's spend per day (`software_factory_spend`) and replaces a job's saved days whenever GitHub shows it, so work whose issue GitHub stops showing still counts and the page adds an all-time total. It shows: today, 7 days, this month with a forecast, 30 days per day, by repo, by model and the costliest jobs and ideas. Jobs from before per-day records count on the day of their last update. An optional **Monthly spend to watch** in Settings is shown against the month; passing it stops nothing.
- Plan usage: the Spend page also shows the Claude and Codex plans' 5-hour and weekly windows (percent used, when each resets). Each machine reads them without spending tokens and sends them with its heartbeat; the freshest reading wins. Claude: the usage endpoint (`api.anthropic.com/api/oauth/usage`) with the machine's Claude token every 5 minutes, falling back to the `rate_limit_event` snapshots in runs' stream output. Codex: the last `token_count` rate-limit snapshot in the newest log under `$CODEX_HOME/sessions` (default `~/.codex`).

## Milestones

1. Scaffold: Bun + TypeScript monorepo (`orchestrator/`, `panel/`, `shared/`), config, GitHub App setup script, semantic-release, commitlint, CI.
2. GitHub Issues source: claim, label state machine, status comment, control issue and lease, polling and webhook, stop.
3. Local executor with Claude Code: worktree, CLI runner, stream parser, `factory` MCP tool, questions and resume. Orchestrator service installers and Dockerfile.
4. Panel: GitHub sign-in, board, run detail, inbox, new job, repositories, settings. Vercel deploy guide.
5. Upstash Box executor: create, exec, wake (built); snapshot-on-idle and warm repo snapshots (later).
6. Codex harness and slots.
7. Merge decisions, evidence and `factory-verify`, screenshots, watchdog, retry, cleanup, post-merge revert.

Each milestone is a PR. You can run the factory locally from milestone 3 onwards.

## Risks to check early

- **Subscription token in a Box.** It is untested that `CLAUDE_CODE_OAUTH_TOKEN` works for headless `claude -p` inside a Box. I'll spike this at the start of milestone 5. The fallback is an Anthropic API key, for Box jobs only.
- **Box pausing mid-run.** A Box with a background process may still count as idle and auto-pause (after 1 hour on free, 6 hours on paid). The spike also checks this. The fallback is `keepAlive` while a run is active.
- **GitHub rate limits.** The App has about 5,000 requests per hour per installation, shared by the panel and every orchestrator. The panel reads from its webhook-fed snapshot. Orchestrators are woken only by events in enabled repos and never by the factory's own writes, and run at most one tick every 10 s. Settings, heartbeats and the lease go to the panel, so they cost no GitHub requests. ETag conditional requests make unchanged reads free. When GitHub refuses for rate limiting, both stop calling until the reset.

## Decisions made

- One hidden status comment per issue next to the labels: OK (2026-12-07).
- Codex is an optional second harness (2026-12-07).
- Orchestrator placement is chosen per install: your machine or an always-on host (2026-12-07).
- Panel can be hosted securely on Vercel (2026-12-07).


## Token economy and reasoning effort

- Every stage has an explicit reasoning effort per harness (Settings › Reasoning effort; Claude `--effort`, Codex `model_reasoning_effort`). Defaults: triage low, investigating medium, implementing high, verifying medium, PM chat low. A repo can override stages, and an `effort:<level>` label sets all stages for one job. The levels are copied into the status comment at claim (`efforts`); `runEffort` is what the live session started with. A stage with another effort than the live session ends the turn and the factory resumes the session at that effort, like a model change. Jobs from before efforts existed carry none and run at the CLI's own default. Haiku never gets `--effort`.
- Runs also cap a command's output (`BASH_MAX_OUTPUT_LENGTH=15000`), and the playbook's "Spend tokens carefully" section asks for targeted reads, filtered output, no needless subagents and no investigation of trivial issues.
