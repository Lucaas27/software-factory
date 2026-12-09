# software-factory

Design: `docs/spec.md`. Read it before changing behaviour.

- Bun workspaces: `shared/` (labels, branch naming, status comment), `orchestrator/` (claims and runs jobs), `panel/` (Next.js, added later).
- Job state lives in GitHub: stage labels and one hidden status comment per issue. Settings live in the panel's config store (`panel/lib/store.ts`: a Supabase table on Vercel, or a local file); heartbeats, the claim lease and the wake/update signals in Supabase too when it is configured, else the Runtime Cache (`panel/lib/runtime-control.ts`, `panel/lib/wake.ts`). With Supabase the Spend page also keeps a spend history (`spendHistory`), which only adds work GitHub no longer shows. Wakes and live output are also broadcast on Supabase Realtime (`panel/lib/realtime.ts`, `orchestrator/src/realtime.ts`); polling stays as the fallback, so Realtime must never be required. Screenshots go to the private `factory-files` Storage bucket (`panel/lib/files.ts`, `orchestrator/src/files.ts`), deleted after 30 days, with the screenshot branch as the fallback. Stay inside Supabase's Free plan. Don't make Supabase the source of truth for jobs. GitHub's webhook can be received by the Supabase Edge Function `supabase/functions/github-webhook` (deploy it with the Supabase connector or CLI, then point the GitHub App's webhook URL at it): it moves the wake number and broadcasts it even when the Vercel panel is unreachable, then relays the delivery to the panel's own webhook route, which stays and keeps working as the direct target. The panel's webhook-fed snapshot (`panel/lib/snapshot.ts`) is a cache that is re-read from GitHub, never a source of truth.
- Commits and PR titles follow Conventional Commits (commitlint runs in CI); semantic-release cuts releases from `main`.
- Branches: `<type>/<short-slug>` for work on this repo.
- Checks: `bun run typecheck` and `bun test`.
- Secrets only from the environment, never from config files or logs.
