# software-factory

Design: `docs/spec.md`. Read it before changing behaviour.

- Bun workspaces: `shared/` (labels, branch naming, status comment), `orchestrator/` (claims and runs jobs), `panel/` (Next.js, added later).
- Job state lives in GitHub: stage labels and one hidden status comment per issue. Settings live in the panel's config store (`panel/lib/store.ts`: a Supabase table on Vercel, or a local file); heartbeats, the claim lease and the wake/update signals in Supabase too when it is configured, else the Runtime Cache (`panel/lib/runtime-control.ts`, `panel/lib/wake.ts`). The GitHub snapshot (`panel/lib/snapshot.ts`) is in Supabase too when configured: expiring `snap:` rows, re-fetched by a function instance only when the row's `updated_at` moves, to keep egress small. With Supabase the Spend page also keeps a spend history (`spendHistory`), which only adds work GitHub no longer shows. Wakes and live output are also broadcast on Supabase Realtime (`panel/lib/realtime.ts`, `orchestrator/src/realtime.ts`); polling stays as the fallback, so Realtime must never be required. Screenshots and finished local transcripts go to the private `factory-files` Storage bucket (`panel/lib/files.ts`, `orchestrator/src/files.ts`), deleted after 30 days, with the screenshot branch and local files as the fallback. Stay inside Supabase's Free plan. Don't make Supabase the source of truth for jobs. The panel's webhook-fed snapshot (`panel/lib/snapshot.ts`) is a cache that is re-read from GitHub, never a source of truth.
- Commits and PR titles follow Conventional Commits (commitlint runs in CI); semantic-release cuts releases from `main`.
- Branches: `<type>/<short-slug>` for work on this repo.
- Checks: `bun run typecheck` and `bun test`.
- Secrets only from the environment, never from config files or logs.
