# software-factory

Design: `docs/spec.md`. Read it before changing behaviour.

- Bun workspaces: `shared/` (labels, branch naming, status comment), `orchestrator/` (claims and runs jobs), `panel/` (Next.js, added later).
- Job state lives in GitHub: stage labels and one hidden status comment per issue. Settings live in the panel's config store (`panel/lib/config.ts`, a Supabase table on Vercel or a local file); heartbeats, the claim lease and wake signals as expiring rows in the same table (`panel/lib/runtime-control.ts`). Don't add another database. The panel's webhook-fed snapshot (`panel/lib/snapshot.ts`) is a cache that is re-read from GitHub, never a source of truth.
- Commits and PR titles follow Conventional Commits (commitlint runs in CI); semantic-release cuts releases from `main`.
- Branches: `<type>/<short-slug>` for work on this repo.
- Checks: `bun run typecheck` and `bun test`.
- Secrets only from the environment, never from config files or logs.
