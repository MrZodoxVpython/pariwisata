-- Google Places review sync (idempotent)
-- Run with: npm run db:migrate

alter table public.site_settings
  add column if not exists google_place_id text,
  add column if not exists tripadvisor_url text;

-- Only the Place ID is stored. Google's terms exempt place IDs from the caching
-- restrictions but forbid storing ratings and review text, so those are fetched
-- live and held in a short in-memory cache (see lib/googleReviews.js).
