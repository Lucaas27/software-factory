-- Run once in the Supabase SQL editor. The panel reaches this table with the service key only.
create table if not exists public.software_factory_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.software_factory_kv enable row level security;
-- No policies: the anon and authenticated keys can read nothing. The service role bypasses RLS.
revoke all on public.software_factory_kv from anon, authenticated;

-- Spend history: one row per day per job or idea, written by the Spend page from GitHub's figures.
create table if not exists public.software_factory_spend (
  day date not null,
  key text not null,
  repo text not null,
  model text not null,
  label text not null,
  href text,
  usd double precision not null,
  updated_at timestamptz not null default now(),
  primary key (day, key)
);
create index if not exists software_factory_spend_key on public.software_factory_spend (key);
alter table public.software_factory_spend enable row level security;
revoke all on public.software_factory_spend from anon, authenticated;
