import { query } from './db.js';

const TTL_MS = 60 * 60 * 1000; // 1 hour — Google forbids long-term caching of review content
const FAIL_BACKOFF_MS = 10 * 60 * 1000; // retry a failed lookup after 10 minutes
const FIELDS = 'id,displayName,rating,userRatingCount,googleMapsUri,reviews';

let cache = { key: null, at: 0, data: null };

/** Reads the Google config from site_settings, with env vars as a fallback. */
export async function getConfig() {
  const { rows } = await query(
    `select google_api_key, google_mode, google_query, google_place_id,
            google_resolved_at, google_last_error
       from public.site_settings where id = 1`
  );
  const row = rows[0] || {};
  return {
    apiKey: (row.google_api_key || process.env.GOOGLE_PLACES_API_KEY || '').trim(),
    mode: row.google_mode || 'auto',
    query: (row.google_query || '').trim(),
    placeId: (row.google_place_id || process.env.GOOGLE_PLACES_PLACE_ID || '').trim(),
    lastAttempt: row.google_resolved_at ? new Date(row.google_resolved_at).getTime() : 0,
    lastError: row.google_last_error || null,
  };
}

async function recordError(message) {
  await query(
    `update public.site_settings
        set google_last_error = $1, google_resolved_at = now()
      where id = 1`,
    [message ? message.slice(0, 300) : null]
  ).catch(() => {});
}

/** Resolves a free-text query to a Place ID using Text Search (New). */
export async function resolvePlaceId(apiKey, textQuery) {
  const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress',
    },
    body: JSON.stringify({ textQuery, maxResultCount: 1 }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Text Search ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
  }
  const place = (await response.json()).places?.[0];
  if (!place?.id) throw new Error(`No place found for "${textQuery}"`);
  return { id: place.id, name: place.displayName?.text || textQuery };
}

function shape(place) {
  const reviews = (place.reviews || []).map((review) => ({
    id: review.name,
    author: review.authorAttribution?.displayName || 'Google user',
    authorPhoto: review.authorAttribution?.photoUri || null,
    authorUri: review.authorAttribution?.uri || null,
    rating: review.rating ?? 5,
    text: review.text?.text || review.originalText?.text || '',
    relativeDate: review.relativePublishTimeDescription || '',
    publishedAt: review.publishTime || null,
    mapsUri: review.googleMapsUri || null,
  }));

  return {
    name: place.displayName?.text || 'Canyoning Bali',
    rating: place.rating ?? null,
    count: place.userRatingCount ?? 0,
    mapsUri: place.googleMapsUri || null,
    // Google can return a rating while withholding the review text entirely.
    // The client uses this to fall back to the curated reviews.
    hasReviews: reviews.length > 0,
    reviews,
  };
}

async function fetchPlace(apiKey, placeId) {
  const response = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
    {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': FIELDS,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Place Details ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
  }
  return shape(await response.json());
}

/**
 * Fetches the Google rating and latest reviews for the configured place.
 * Returns null when Google is disabled, unconfigured, or unreachable — callers
 * then fall back to the curated reviews stored in the database.
 */
export async function getGoogleReviews({ force = false } = {}) {
  const config = await getConfig();
  if (config.mode === 'off' || !config.apiKey) return null;

  let placeId = config.placeId;
  if (config.mode === 'auto' && !placeId) {
    // Back off after a failure so a bad key does not hit Google on every request.
    if (config.lastError && Date.now() - config.lastAttempt < FAIL_BACKOFF_MS) return null;

    const textQuery = config.query || 'Canyoning Bali';
    try {
      const resolved = await resolvePlaceId(config.apiKey, textQuery);
      placeId = resolved.id;
      await query(
        `update public.site_settings
            set google_place_id = $1, google_resolved_at = now(), google_last_error = null
          where id = 1`,
        [placeId]
      );
    } catch (error) {
      await recordError(error.message);
      return null;
    }
  }
  if (!placeId) return null;

  const cacheKey = `${placeId}:${config.apiKey.slice(-6)}`;
  if (!force && cache.data && cache.key === cacheKey && Date.now() - cache.at < TTL_MS) {
    return cache.data;
  }

  try {
    const data = await fetchPlace(config.apiKey, placeId);
    cache = { key: cacheKey, at: Date.now(), data };
    await query('update public.site_settings set google_last_error = null where id = 1').catch(() => {});
    return data;
  } catch (error) {
    await recordError(error.message);
    return cache.key === cacheKey ? cache.data : null;
  }
}

/** Clears the in-memory cache so the next read hits Google immediately. */
export function clearCache() {
  cache = { key: null, at: 0, data: null };
}
