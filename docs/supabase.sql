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

-- Job files: screenshots and gzipped run transcripts, in a private Storage bucket. Machines upload
-- with signed URLs the panel makes; the owner reads with five-minute signed URLs. The panel deletes
-- each file 30 days after upload. No policies on storage.objects for this bucket: only the service
-- key and signed URLs reach it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('factory-files', 'factory-files', false, 20971520, array['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/gzip'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.software_factory_files (
  path text primary key,
  job text not null,
  kind text not null check (kind in ('screenshot', 'transcript')),
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists software_factory_files_job on public.software_factory_files (job);
create index if not exists software_factory_files_created on public.software_factory_files (created_at);
alter table public.software_factory_files enable row level security;
revoke all on public.software_factory_files from anon, authenticated;

-- Sizes for the Spend page's Supabase line: the database and the job-files bucket, against the
-- Free plan's 500 MB and 1 GB. Only the service key may call it.
create or replace function public.software_factory_usage()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'db_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'storage_bytes', coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o where o.bucket_id = 'factory-files'), 0),
    'files', (select count(*) from storage.objects o where o.bucket_id = 'factory-files')
  );
$$;
revoke all on function public.software_factory_usage() from public, anon, authenticated;
grant execute on function public.software_factory_usage() to service_role;
