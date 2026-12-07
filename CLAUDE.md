# software-factory

Design: `docs/spec.md`. Read it before changing behaviour.

- Bun workspaces: `shared/` (labels, branch naming, status comment), `orchestrator/` (claims and runs jobs), `panel/` (Next.js, added later).
- Job state lives in GitHub: stage labels and one hidden status comment per issue. Settings live in the panel's config store (`panel/lib/config.ts`, private Blob or a local file); heartbeats and the claim lease in the panel's Runtime Cache (`panel/lib/runtime-control.ts`). Don't add a database. The panel's webhook-fed snapshot (`panel/lib/snapshot.ts`) is a cache that is re-read from GitHub, never a source of truth.
- Commits and PR titles follow Conventional Commits (commitlint runs in CI); semantic-release cuts releases from `main`.
- Branches: `<type>/<short-slug>` for work on this repo.
- Checks: `bun run typecheck` and `bun test`.
- Secrets only from the environment, never from config files or logs.
