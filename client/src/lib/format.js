export const RATES = { IDR: 1, USD: 0.000062, EUR: 0.000057, AUD: 0.000094, CNY: 0.00044 };

const moneyFormatters = {};

export function formatMoney(idr, currency = 'IDR') {
  const cur = RATES[currency] ? currency : 'IDR';
  if (!moneyFormatters[cur]) {
    moneyFormatters[cur] = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: cur,
      maximumFractionDigits: 0,
    });
  }
  const formatted = moneyFormatters[cur].format(Number(idr || 0) * RATES[cur]);
  return cur === 'IDR' ? formatted : `≈ ${formatted}`;
}

export const formatIDR = (value) => formatMoney(value, 'IDR');

export function photoUrl(id, width = 800) {
  if (!id) return '';
  const src = String(id);
  if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return src;
  if (/^\d+$/.test(src)) {
    return `https://images.pexels.com/photos/${src}/pexels-photo-${src}.jpeg?auto=compress&cs=tinysrgb&w=${width}`;
  }
  const normalized = src.startsWith('/') ? src : `/${src}`;
  // The seed data stores a generated width (e.g. /assets/tours/egar-1200.webp,
  // ~260 KB). Browsers that honour srcset never fetch it, but the plain `src`
  // and the small thumbnails in the booking dialog still did. Point those at
  // the nearest generated width instead of the widest file.
  return localVariant(normalized, nearestLocalWidth(width), 'webp') || normalized;
}

// Pexels serves any width from the same photo id, so a srcset lets the browser
// download a small file on a phone and only pay for the wide one on desktop.
// Local tour art works the same way, but the variants are generated at build
// time (see /assets/tours/*-400|800|1200.ext) instead of on the fly.
const LOCAL_WIDTHS = [400, 800, 1200];

function nearestLocalWidth(width) {
  const target = Number(width) || 800;
  return LOCAL_WIDTHS.find((w) => w >= target) || LOCAL_WIDTHS[LOCAL_WIDTHS.length - 1];
}

function localVariant(src, width, ext) {
  // '/assets/tours/egar.webp' -> '/assets/tours/egar-800.avif'
  // '/assets/tours/egar-1200.webp' -> '/assets/tours/egar-800.avif'
  // A path that already names a generated width is normalised first, so a
  // stored `-1200` value does not become `-1200-800`.
  if (!/^\/?assets\/tours\/[\w-]+\.webp$/.test(src)) return null;
  const base = src.replace(/-\d+\.webp$/, '.webp');
  return base.replace(/\.webp$/, `-${width}.${ext}`);
}

export function photoSrcSet(id, widths = [400, 800, 1200, 1600]) {
  if (!id) return undefined;
  const src = String(id);
  if (/^\d+$/.test(src)) {
    return widths
      .map((w) => `${photoUrl(src, w)} ${w}w`)
      .join(', ');
  }
  if (localVariant(src, LOCAL_WIDTHS[0], 'webp')) {
    return LOCAL_WIDTHS.map((w) => `${localVariant(src, w, 'webp')} ${w}w`).join(', ');
  }
  return undefined;
}

// AVIF equivalent of photoSrcSet, for the local tour art only.
export function photoAvifSrcSet(id) {
  if (!id) return undefined;
  const src = String(id);
  if (!localVariant(src, LOCAL_WIDTHS[0], 'avif')) return undefined;
  return LOCAL_WIDTHS.map((w) => `${localVariant(src, w, 'avif')} ${w}w`).join(', ');
}

export function tourImage(tour, width = 1200) {
  return photoUrl(tour?.image || tour?.galleryIds?.[0], width);
}

export function articleImage(article, width = 800) {
  return photoUrl(article?.imageId, width);
}

export function tourImageSrcSet(tour) {
  return photoSrcSet(tour?.image || tour?.galleryIds?.[0]);
}

export function tourImageAvifSrcSet(tour) {
  return photoAvifSrcSet(tour?.image || tour?.galleryIds?.[0]);
}

export function articleImageSrcSet(article) {
  return photoSrcSet(article?.imageId);
}

const ARTICLE_EXCERPTS = {
  'first-canyon': 'From the safety briefing to your first rappel — a realistic walkthrough of the day, nerves included.',
  'choose-canyon': 'Difficulty, swims, rappel heights and who each route suits best — a side-by-side comparison.',
  'packing-list': 'The short list that makes a difference, plus the things that are better left at the hotel.',
};

export function articleExcerpt(article) {
  if (article?.slug && ARTICLE_EXCERPTS[article.slug]) return ARTICLE_EXCERPTS[article.slug];
  return (article?.body || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

export function articleDate(meta = '') {
  const base = meta.split('·')[0].trim();
  const date = new Date(base);
  if (!base || Number.isNaN(date.getTime())) return base;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDate(value) {
  if (!value) return '';
  const date = new Date(`${value}`.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function localISO(date = new Date()) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localISO(d);
}

export function addMonthsISO(iso, months) {
  const d = new Date(`${iso}T12:00:00`);
  d.setMonth(d.getMonth() + months);
  return localISO(d);
}