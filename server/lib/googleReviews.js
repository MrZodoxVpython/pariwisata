import { query } from './db.js';

const TTL_MS = 60 * 60 * 1000; // 1 hour — Google forbids long-term caching of review content
const FAIL_BACKOFF_MS = 10 * 60 * 1000; // retry a failed lookup after 10 minutes
// A 429 means the daily quota is gone. Retrying every 10 minutes only wastes the
// remaining budget, so quota rejections back off for a full hour.
const QUOTA_BACKOFF_MS = 60 * 60 * 1000;
const FIELDS = 'id,displayName,rating,userRatingCount,googleMapsUri,reviews';

/** True for the "you have used your daily allowance" answer from Google. */
function isQuotaError(message) {
  return /quota|RESOURCE_EXHAUSTED|\b429\b/i.test(String(message || ''));
}

/** Reads the Google config from site_settings, with env vars as a fallback. */
export async function getConfig() {
  const { rows } = await query(
    `select google_api_key, google_mode, google_query, google_place_id,
            google_resolved_at, google_last_error, google_last_attempt_at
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
    // Falls back to google_resolved_at so existing deployments keep a sane
    // backoff window until the new column is populated.
    lastAttemptAt: row.google_last_attempt_at
      ? new Date(row.google_last_attempt_at).getTime()
      : row.google_resolved_at
        ? new Date(row.google_resolved_at).getTime()
        : 0,
  };
}

async function recordError(message) {
  await query(
    `update public.site_settings
        set google_last_error = $1, google_last_attempt_at = now()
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

  // A quota rejection is sticky: retrying sooner cannot succeed and only makes
  // the next day start with less headroom.
  if (!force && config.lastError) {
    const window = isQuotaError(config.lastError) ? QUOTA_BACKOFF_MS : FAIL_BACKOFF_MS;
    if (Date.now() - config.lastAttemptAt < window) {
      // Serving a slightly old rating beats showing nothing while Google is
      // refusing requests, so the backoff path accepts a stale row.
      return readSharedCache(placeId, { allowStale: true });
    }
  }

  if (!force) {
    const cached = await readSharedCache(placeId);
    if (cached) return cached;
  }

  try {
    const data = await fetchPlace(config.apiKey, placeId);
    await writeSharedCache(placeId, data);
    return data;
  } catch (error) {
    await recordError(error.message);
    // Prefer the last good payload over an empty homepage. A stale rating with
    // its age attached beats no reviews at all.
    return readSharedCache(placeId, { allowStale: true });
  }
}

/**
 * Reads the payload shared by every serverless instance. Returns null when the
 * row is missing or older than TTL_MS, unless `allowStale` is set (used when
 * Google is unreachable and a slightly old rating is better than none).
 */
async function readSharedCache(placeId, { allowStale = false } = {}) {
  const { rows } = await query(
    'select data, fetched_at from public.google_place_cache where place_id = $1',
    [placeId]
  ).catch(() => ({ rows: [] }));

  const row = rows[0];
  if (!row) return null;

  const age = Date.now() - new Date(row.fetched_at).getTime();
  if (!allowStale && age >= TTL_MS) return null;

  const data = row.data || null;
  if (!data) return null;
  // Carry the age so callers can tell a live reading from a stale one.
  return { ...data, cachedAt: row.fetched_at, stale: age >= TTL_MS };
}

async function writeSharedCache(placeId, data) {
  // One row per place. Dropping other rows keeps the table from accumulating
  // entries when the admin changes the configured Place ID.
  await query(
    `delete from public.google_place_cache where place_id <> $1`,
    [placeId]
  ).catch(() => {});
  await query(
    `insert into public.google_place_cache (place_id, data, fetched_at)
     values ($1, $2::jsonb, now())
     on conflict (place_id) do update
        set data = excluded.data, fetched_at = now()`,
    [placeId, JSON.stringify(data)]
  ).catch(() => {});
  await query(
    'update public.site_settings set google_last_error = null, google_last_attempt_at = now() where id = 1'
  ).catch(() => {});
}

/**
 * Invalidates the cache so the next read goes to Google.
 *
 * The cache lives in Postgres, not in process memory, so dropping a local
 * variable would only affect the instance that happens to serve the admin
 * request. Instead the rows are aged out: a normal read treats them as expired,
 * while the backoff/failure path can still serve them as a stale fallback.
 *
 * Deleting the rows outright would mean a failed admin test (quota exhausted,
 * bad key) also blanks the rating on the homepage. Ageing them keeps the last
 * good rating usable.
 */
export async function clearCache() {
  await query(
    `update public.google_place_cache set fetched_at = to_timestamp(0)`
  ).catch(() => {});
}
