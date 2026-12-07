# software-factory

Design: `docs/spec.md`. Read it before changing behaviour.

- Bun workspaces: `shared/` (labels, branch naming, status comment), `orchestrator/` (claims and runs jobs), `panel/` (Next.js, added later).
- GitHub is the only store: stage labels, one hidden status comment per issue, and the pinned Factory control issue. Don't add a database. The panel's webhook-fed snapshot (`panel/lib/snapshot.ts`) is a cache that is re-read from GitHub, never a source of truth.
- Commits and PR titles follow Conventional Commits (commitlint runs in CI); semantic-release cuts releases from `main`.
- Branches: `<type>/<short-slug>` for work on this repo.
- Checks: `bun run typecheck` and `bun test`.
- Secrets only from the environment, never from config files or logs.
