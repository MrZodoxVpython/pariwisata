-- Shared cache for Google Places data (idempotent)
--
-- Why this exists: the Google fetch used to be cached only in process memory.
-- On Vercel every serverless instance has its own memory, so a busy day meant
-- dozens of independent Place Details calls per hour. That burned the daily
-- `GetPlaceRequest` quota and Google started answering 429, which silently
-- dropped the review text from the homepage.
--
-- Storing the payload in Postgres gives every instance one shared cache with a
-- single TTL, so the quota cost is bounded by the TTL instead of by traffic.
--
-- Only the shaped payload is stored (rating, count, up to 5 reviews). Google's
-- terms allow caching review content for a limited time; the 1 hour TTL in
-- lib/googleReviews.js enforces that. The Place ID stays in site_settings.
--
-- Run with: npm run db:migrate

create table if not exists public.google_place_cache (
  place_id text primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);

-- The cache is a single row per place; old rows are pruned by the writer when
-- the configured Place ID changes.
create index if not exists google_place_cache_fetched_idx
  on public.google_place_cache (fetched_at);

-- When the last attempt to reach Google happened, independent of whether it
-- succeeded. `google_resolved_at` only tracks Place ID resolution, so it cannot
-- be used to back off after a quota rejection.
alter table public.site_settings
  add column if not exists google_last_attempt_at timestamptz;
