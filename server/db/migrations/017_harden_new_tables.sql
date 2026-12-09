-- Canyoning Bali — lock down every table that was added after the original
-- schema.sql / 001_admin.sql hardening pass.
--
-- 017_harden_new_tables.sql
--
-- Background: schema.sql and 001_admin.sql enable RLS and revoke anon/authenticated
-- grants only for the tables that existed at that moment. Tables added later
-- (payments, webhook_logs, sheet_exports, google_place_cache, ...) were never
-- hardened, so Supabase PostgREST exposed them to anyone holding the anon key.
--
-- This migration is written to be idempotent and future-proof: instead of a
-- hard-coded list it walks every table in the public schema and applies the same
-- treatment. The API server connects as the `postgres` role, which owns the
-- tables and is therefore unaffected by RLS.
--
-- Run with: npm run db:migrate

do $$
declare
  t text;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      -- Skip tables owned by an extension or Supabase internals.
      and c.relname not like 'pg_%'
      and c.relname not like '\_%'
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Sequences are not covered by table RLS; revoke them too.
revoke all on all sequences in schema public from anon, authenticated;

-- Belt and braces for the tables that were specifically exposed: revoke the
-- default privileges so a future `create table` cannot inherit public grants.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
