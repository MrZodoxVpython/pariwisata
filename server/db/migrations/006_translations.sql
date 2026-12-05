-- Canyoning Bali — per-locale content translations (idempotent)
-- Run with: npm run db:migrate
--
-- Stores human-written translations for database content on a single JSONB
-- column per row, keyed by locale:
--
--   tours.i18n = {
--     "id": { "name": "...", "short": "...", "long": "...", "duration": "...",
--             "group": "...", "swim": "...", "badge": "...", "level": "...",
--             "bestFor": "...", "meeting": "...", "cancellation": "...",
--             "inclusions": [...], "exclusions": [...], "requirements": [...],
--             "bring": [...], "itinerary": [{ "time": "...", "title": "...",
--             "text": "..." }] },
--     "zh": { ... }
--   }
--
--   faqs.i18n = { "id": { "q": "...", "a": "..." }, "zh": { ... } }
--
-- Nothing here replaces the English source columns: the API returns both the
-- source row and this map, and the client falls back to English (then to the
-- bundled dictionary) when a locale is missing.

alter table public.tours
  add column if not exists i18n jsonb not null default '{}'::jsonb;

alter table public.faqs
  add column if not exists i18n jsonb not null default '{}'::jsonb;

alter table public.articles
  add column if not exists i18n jsonb not null default '{}'::jsonb;

alter table public.guides
  add column if not exists i18n jsonb not null default '{}'::jsonb;

alter table public.quiz_questions
  add column if not exists i18n jsonb not null default '{}'::jsonb;

-- Guard against hand-edited rows that are not objects.
alter table public.tours
  drop constraint if exists tours_i18n_object_check;
alter table public.tours
  add constraint tours_i18n_object_check check (jsonb_typeof(i18n) = 'object');

alter table public.faqs
  drop constraint if exists faqs_i18n_object_check;
alter table public.faqs
  add constraint faqs_i18n_object_check check (jsonb_typeof(i18n) = 'object');

alter table public.articles
  drop constraint if exists articles_i18n_object_check;
alter table public.articles
  add constraint articles_i18n_object_check check (jsonb_typeof(i18n) = 'object');

alter table public.guides
  drop constraint if exists guides_i18n_object_check;
alter table public.guides
  add constraint guides_i18n_object_check check (jsonb_typeof(i18n) = 'object');

alter table public.quiz_questions
  drop constraint if exists quiz_questions_i18n_object_check;
alter table public.quiz_questions
  add constraint quiz_questions_i18n_object_check check (jsonb_typeof(i18n) = 'object');
