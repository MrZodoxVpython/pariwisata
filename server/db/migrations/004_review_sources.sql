-- Real review provenance (idempotent)
-- Run with: npm run db:migrate

alter table public.reviews
  add column if not exists source_url text;

-- A review labelled "Google" or "TripAdvisor" must link to the original review
-- so the claim can be verified. Enforced in the admin API (routes/admin/reviews.js)
-- rather than the database, because curated rows may use free-text sources such as
-- "Guest survey" that have no public URL.
