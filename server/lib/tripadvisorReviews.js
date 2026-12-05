import { query } from './db.js';

/**
 * Tripadvisor reviews via the Terra Partner API.
 *
 * The legacy Content API is deprecated; Terra is the supported replacement and
 * requires a partner API key plus a Location ID that Tripadvisor has allowlisted
 * for the account. When either is missing this module stays inert and the site
 * simply renders Google + curated reviews.
 *
 * Docs: https://docs.terra.tripadvisor.com/reference/locationreviewsget
 */

const BASE = 'https://terra.tripadvisor.com/api';
const TTL_MS = 60 * 60 * 1000; // 1 hour — Terra's caching policy allows short-lived caches
const FAIL_BACKOFF_MS = 10 * 60 * 1000; // retry a failed lookup after 10 minutes
const MAX_REVIEWS = 5;

let cache = { key: null, at: 0, data: null };

/** Reads the Tripadvisor config from site_settings, with env vars as a fallback. */
export async function getConfig() {
  const { rows } = await query(
    `select tripadvisor_api_key, tripadvisor_mode, tripadvisor_location_id,
            tripadvisor_resolved_at, tripadvisor_last_error
       from public.site_settings where id = 1`
  );
  const row = rows[0] || {};
  return {
    apiKey: (row.tripadvisor_api_key || process.env.TRIPADVISOR_API_KEY || '').trim(),
    mode: row.tripadvisor_mode || 'off',
    locationId: (row.tripadvisor_location_id || process.env.TRIPADVISOR_LOCATION_ID || '').trim(),
    lastAttempt: row.tripadvisor_resolved_at ? new Date(row.tripadvisor_resolved_at).getTime() : 0,
    lastError: row.tripadvisor_last_error || null,
  };
}

async function recordError(message) {
  await query(
    `update public.site_settings
        set tripadvisor_last_error = $1, tripadvisor_resolved_at = now()
      where id = 1`,
    [message ? message.slice(0, 300) : null]
  ).catch(() => {});
}

/** Picks the primary translation, falling back to the first entry. */
export function pickText(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const primary = list.find((item) => item?.primary) || list[0];
  return primary?.value || '';
}

async function terraGet(apiKey, path) {
  const response = await fetch(`${BASE}${path}`, {
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Terra ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
  }
  return response.json();
}

/** Normalises a Terra review into the shape the site already renders. */
export function shapeReview(review) {
  return {
    id: `ta-${review.id}`,
    author: review.user?.username || 'Tripadvisor member',
    authorPhoto: review.user?.avatar_url?.url || null,
    authorUri: null,
    rating: review.rating ?? 5,
    title: pickText(review.title),
    text: pickText(review.text),
    relativeDate: review.travel_date || '',
    publishedAt: review.publish_ts || null,
    url: review.url || null,
  };
}

/**
 * Fetches the Tripadvisor rating and latest reviews for the configured location.
 * Returns null when Tripadvisor is off, unconfigured, or unreachable.
 */
export async function getTripadvisorReviews({ force = false } = {}) {
  const config = await getConfig();
  if (config.mode === 'off' || !config.apiKey || !config.locationId) return null;

  // Back off after a failure so a bad key does not hit Terra on every request.
  if (!force && config.lastError && Date.now() - config.lastAttempt < FAIL_BACKOFF_MS) return null;

  const cacheKey = `${config.locationId}:${config.apiKey.slice(-6)}`;
  if (!force && cache.data && cache.key === cacheKey && Date.now() - cache.at < TTL_MS) {
    return cache.data;
  }

  const id = encodeURIComponent(config.locationId);

  try {
    const [location, reviews] = await Promise.all([
      terraGet(config.apiKey, `/locations/${id}?version=1`),
      terraGet(config.apiKey, `/locations/${id}/reviews?version=1&language=en&size=${MAX_REVIEWS}`),
    ]);

    const overall = location?.traveler_ratings?.overall || {};
    const items = (reviews?.data || []).map(shapeReview).filter((review) => review.text);

    const data = {
      name: pickText(location?.names) || 'Canyoning Bali',
      rating: overall.rating ?? null,
      count: overall.count ?? 0,
      url: location?.urls?.tripadvisor?.main || null,
      // Terra can return a rating while the review pool is empty; the client
      // uses this to decide whether to render Tripadvisor cards.
      hasReviews: items.length > 0,
      reviews: items,
    };

    cache = { key: cacheKey, at: Date.now(), data };
    await query('update public.site_settings set tripadvisor_last_error = null where id = 1').catch(
      () => {}
    );
    return data;
  } catch (error) {
    await recordError(error.message);
    return cache.key === cacheKey ? cache.data : null;
  }
}

/** Clears the in-memory cache so the next read hits Terra immediately. */
export function clearCache() {
  cache = { key: null, at: 0, data: null };
}
