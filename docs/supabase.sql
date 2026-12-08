-- Run once in the Supabase SQL editor. The panel reaches this table with the service key only.
create table if not exists public.software_factory_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.software_factory_kv enable row level security;
-- No policies: the anon and authenticated keys can read nothing. The service role bypasses RLS.
revoke all on public.software_factory_kv from anon, authenticated;
