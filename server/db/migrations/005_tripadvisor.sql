-- Tripadvisor (Terra) configuration managed from the admin panel (idempotent)
-- Run with: npm run db:migrate

alter table public.site_settings
  add column if not exists tripadvisor_api_key text,
  add column if not exists tripadvisor_location_id text,
  add column if not exists tripadvisor_mode text not null default 'off',
  add column if not exists tripadvisor_resolved_at timestamptz,
  add column if not exists tripadvisor_last_error text;

-- tripadvisor_mode:
--   'off'    → do not call Tripadvisor; the site uses Google + curated reviews
--   'on'     → fetch the location rating and latest reviews from Terra
--   'manual' → same as 'on', but the Location ID is typed by the admin
alter table public.site_settings
  drop constraint if exists site_settings_tripadvisor_mode_check;
alter table public.site_settings
  add constraint site_settings_tripadvisor_mode_check
  check (tripadvisor_mode in ('off', 'on', 'manual'));
