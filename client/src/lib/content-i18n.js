// -----------------------------------------------------------------------------
// Database content translation resolver.
//
// The public site renders two kinds of copy:
//   1. static interface text, translated by the DOM walker (domTranslate.js)
//   2. database rows (tours, FAQs, articles, guides, quiz), which the DOM
//      walker deliberately leaves alone so that switching back to English is
//      always lossless.
//
// This module handles the second kind. Every row may carry an `i18n` object
// keyed by locale, written by an editor in the admin panel:
//
//   tour.i18n = { id: { short: '...', duration: '...' }, zh: { ... } }
//
// Lookup order is: database translation -> bundled fallback dictionary ->
// original English from the row. Fallbacks keep the page usable when a new tour
// is added and nobody has translated it yet.
// -----------------------------------------------------------------------------

import { ID_CONTENT, ZH_CONTENT } from './content-dictionary.js';

// ZH_CONTENT is null until the Chinese bundle is fetched, so it is read through
// this getter instead of being captured once at module load.
const LOCALES = { id: ID_CONTENT, get zh() { return ZH_CONTENT; } };

// -----------------------------------------------------------------------------
// Structured value formatting.
//
// Some tour fields are data, not prose: "Max 8 guests", "6–7 hours", "Optional",
// "4 natural slides". Translating them word-by-word would corrupt the numbers,
// so they get pattern formatters instead. The numeric part always comes from the
// database; only the surrounding words change.
// -----------------------------------------------------------------------------

const META_WORDS = {
  id: {
    max: (n) => `Maks ${n} tamu`,
    hours: (range) => `${range} jam`,
    optional: 'Opsional',
    required: 'Wajib',
    slides: (n) => `${n} slide alami`,
    naturalSlides: (n) => `${n} slide alami`,
    meters: (range) => `${range} m`,
  },
  zh: {
    max: (n) => `最多 ${n} 位客人`,
    hours: (range) => `${range} 小时`,
    optional: '可选',
    required: '必需',
    slides: (n) => `${n} 条天然滑道`,
    naturalSlides: (n) => `${n} 条天然滑道`,
    meters: (range) => `${range} 米`,
  },
};

// "Max 8 guests" / "Max 15 guests" -> locale form. Also accepts "8 guests".
function formatGroup(value, words) {
  if (!value) return value;
  const match = /^(?:Max\s+)?(\d+)\s+guests?$/i.exec(value.trim());
  return match ? words.max(match[1]) : value;
}

// "6–7 hours" / "6-7 hours" / "1 hour" -> locale form.
function formatDuration(value, words) {
  if (!value) return value;
  const match = /^([\d–\-]+)\s*hours?$/i.exec(value.trim());
  return match ? words.hours(match[1]) : value;
}

// "Optional" / "Required" (also used inside "Swim: Optional").
function formatSwim(value, words) {
  if (!value) return value;
  const key = value.trim().toLowerCase();
  if (key === 'optional') return words.optional;
  if (key === 'required') return words.required;
  return value;
}

// "4 natural slides" -> locale form.
function formatSlides(value, words) {
  if (!value) return value;
  const match = /^(\d+)\s+(?:natural\s+)?slides?$/i.exec(value.trim());
  return match ? words.slides(match[1]) : value;
}

// "3–5 m" -> locale unit.
function formatMeters(value, words) {
  if (!value) return value;
  const match = /^([\d–\-]+)\s*m$/i.exec(value.trim());
  return match ? words.meters(match[1]) : value;
}


function pick(row, locale, field) {
  const translated = row?.i18n?.[locale]?.[field];
  if (Array.isArray(translated)) return translated.length ? translated : null;
  if (typeof translated === 'string' && translated.trim()) return translated;
  return null;
}

function fallback(collection, key, locale, field) {
  const dict = LOCALES[locale];
  if (!dict) return null;
  const entry = dict[collection]?.[key];
  if (!entry) return null;
  const value = entry[field];
  if (Array.isArray(value)) return value.length ? value : null;
  if (typeof value === 'string' && value.trim()) return value;
  return null;
}

// Generic resolver for a single field. `collection` and `key` identify the
// bundled fallback entry; both are optional.
export function localizeText(row, locale, field, collection, key) {
  if (!row || !locale || locale === 'en') return row?.[field];
  return (
    pick(row, locale, field) ??
    fallback(collection, key ?? row?.id ?? row?.slug, locale, field) ??
    row?.[field]
  );
}

// Same, for array fields (inclusions, requirements, bring, options, ...).
export function localizeList(row, locale, field, collection, key) {
  const source = row?.[field];
  if (!Array.isArray(source)) return source;
  if (!locale || locale === 'en') return source;
  return (
    pick(row, locale, field) ??
    fallback(collection, key ?? row?.id ?? row?.slug, locale, field) ??
    source
  );
}

// Itinerary entries carry three translatable fields each.
export function localizeItinerary(row, locale) {
  const source = row?.itinerary;
  if (!Array.isArray(source)) return source;
  if (!locale || locale === 'en') return source;

  const translated = pick(row, locale, 'itinerary');
  if (translated && translated.length) {
    return source.map((step, index) => ({
      ...step,
      title: translated[index]?.title || step.title,
      text: translated[index]?.text || step.text,
    }));
  }

  const dictSteps = fallback('tours', row?.id, locale, 'itinerary');
  if (dictSteps && dictSteps.length) {
    return source.map((step, index) => ({
      ...step,
      title: dictSteps[index]?.title || step.title,
      text: dictSteps[index]?.text || step.text,
    }));
  }

  return source;
}

// FAQ rows store the pair as q/a. The bundled fallback is keyed by the English
// question text (the database id is a sequence and differs per environment).
export function localizeFaq(row, locale) {
  if (!row || !locale || locale === 'en') return { q: row?.q, a: row?.a };
  return {
    q:
      pick(row, locale, 'q') ??
      pick(row, locale, 'question') ??
      fallback('faqs', row.q, locale, 'q') ??
      row.q,
    a:
      pick(row, locale, 'a') ??
      pick(row, locale, 'answer') ??
      fallback('faqs', row.q, locale, 'a') ??
      row.a,
  };
}

// Convenience wrapper so components can translate a whole tour in one call.
export function localizeTour(tour, locale) {
  if (!tour) return tour;
  const words = META_WORDS[locale];
  return {
    ...tour,
    name: localizeText(tour, locale, 'name', 'tours'),
    short: localizeText(tour, locale, 'short', 'tours'),
    long: localizeText(tour, locale, 'long', 'tours'),
    duration: words ? formatDuration(tour.duration, words) : tour.duration,
    group: words ? formatGroup(tour.group, words) : tour.group,
    swim: words ? formatSwim(tour.swim, words) : tour.swim,
    jumps: words ? formatMeters(tour.jumps, words) : tour.jumps,
    slides: words ? formatSlides(tour.slides, words) : tour.slides,
    badge: localizeText(tour, locale, 'badge', 'tours'),
    level: localizeText(tour, locale, 'level', 'tours'),
    bestFor: localizeText(tour, locale, 'bestFor', 'tours'),
    meeting: localizeText(tour, locale, 'meeting', 'tours'),
    cancellation: localizeText(tour, locale, 'cancellation', 'tours'),
    inclusions: localizeList(tour, locale, 'inclusions', 'tours'),
    exclusions: localizeList(tour, locale, 'exclusions', 'tours'),
    requirements: localizeList(tour, locale, 'requirements', 'tours'),
    bring: localizeList(tour, locale, 'bring', 'tours'),
    itinerary: localizeItinerary(tour, locale),
  };
}

export function localizeArticle(article, locale) {
  if (!article) return article;
  return {
    ...article,
    kicker: localizeText(article, locale, 'kicker', 'articles'),
    title: localizeText(article, locale, 'title', 'articles'),
    meta: localizeText(article, locale, 'meta', 'articles'),
    body: localizeText(article, locale, 'body', 'articles'),
  };
}

export function localizeGuide(guide, locale) {
  if (!guide) return guide;
  // Guides are keyed by name in the bundled dictionary: names are stable across
  // environments, while the database id is a per-database sequence.
  const key = guide.name;
  return {
    ...guide,
    role: localizeText(guide, locale, 'role', 'guides', key),
    years: localizeText(guide, locale, 'years', 'guides', key),
    bio: localizeText(guide, locale, 'bio', 'guides', key),
    languages: localizeText(guide, locale, 'languages', 'guides', key),
  };
}

export function localizeQuiz(question, locale) {
  if (!question) return question;
  const options = Array.isArray(question.options)
    ? question.options.map((option, index) => {
        if (!locale || locale === 'en') return option;
        const translated =
          pick(question, locale, 'options')?.[index] ||
          fallback('quiz', question.key, locale, 'options')?.[index];
        if (!translated) return option;
        // Only the wording changes: `value` drives the scoring and must survive.
        return {
          ...option,
          label: translated.label || option.label,
          desc: translated.desc || option.desc,
        };
      })
    : question.options;

  return {
    ...question,
    q: localizeText(question, locale, 'q', 'quiz', question.key),
    options,
  };
}
