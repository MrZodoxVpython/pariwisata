-- Canyoning Bali — shared rate-limit buckets.
--
-- 019_rate_limits.sql
--
-- Background: middleware/rateLimit.js and middleware/loginRateLimit.js kept their
-- counters in a per-process Map. That is correct on a single long-running server,
-- but the production deploy runs on Vercel, where every lambda instance has its
-- own memory and more instances spin up under load. A 60/10-minute cap or a
-- 5-attempt login lockout therefore degraded into "N times the limit" simply by
-- spreading requests across instances.
--
-- This table gives those limiters one counter everybody can see. The API server
-- connects as the `postgres` role, which bypasses RLS (see 017_harden_new_tables),
-- so the endpoints stay closed to anon/authenticated PostgREST clients.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate

create table if not exists public.rate_limit_buckets (
  bucket_key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null
);

create index if not exists rate_limit_buckets_reset_at_idx
  on public.rate_limit_buckets (reset_at);

-- Atomically count one hit and report the resulting window.
--
-- The whole operation is a single statement so two concurrent lambdas cannot
-- both read `count = 4` and each write `5`, which would let a burst slip past a
-- 5-attempt lockout. A window whose reset_at has passed starts over at 1.
create or replace function public.rate_limit_hit(p_key text, p_window_ms bigint)
returns table (hit_count integer, window_reset_at timestamptz)
language sql
as $$
  insert into public.rate_limit_buckets as b (bucket_key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0))
  on conflict (bucket_key) do update
    set count = case when b.reset_at <= now() then 1 else b.count + 1 end,
        reset_at = case
          when b.reset_at <= now() then now() + make_interval(secs => p_window_ms / 1000.0)
          else b.reset_at
        end
  returning b.count, b.reset_at;
$$;

alter table public.rate_limit_buckets enable row level security;

do $$
declare
  t text := 'rate_limit_buckets';
begin
  execute format('revoke all on table public.%I from anon, authenticated', t);
end $$;
