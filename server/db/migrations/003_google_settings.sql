-- Google Places configuration managed from the admin panel (idempotent)
-- Run with: npm run db:migrate

alter table public.site_settings
  add column if not exists google_api_key text,
  add column if not exists google_mode text not null default 'auto',
  add column if not exists google_query text,
  add column if not exists google_resolved_at timestamptz,
  add column if not exists google_last_error text;

-- google_mode:
--   'auto'   → resolve the Place ID by searching google_query (defaults to the site name)
--   'manual' → use google_place_id exactly as typed by the admin
--   'off'    → do not call Google at all; the site uses the curated reviews table
alter table public.site_settings
  drop constraint if exists site_settings_google_mode_check;
alter table public.site_settings
  add constraint site_settings_google_mode_check
  check (google_mode in ('auto', 'manual', 'off'));
