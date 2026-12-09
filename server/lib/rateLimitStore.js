import { query } from '../lib/db.js';

/**
 * Shared counter store for the rate limiters.
 *
 * Why this exists: the limiters used to keep a Map per Node process. On Vercel
 * each request may be served by a different lambda with its own memory, so a
 * "60 per 10 minutes" cap or a 5-attempt login lockout could be multiplied
 * simply by spreading requests across instances.
 *
 * Two backends:
 *  - `hit`      — atomic increment in Postgres, shared by every instance.
 *  - `localHit` — the original in-process Map, used when the database is not
 *                 configured (local dev, unit tests) or when the shared hit
 *                 fails, so a database hiccup never breaks the endpoint.
 *
 * Both return the same shape so callers do not care which one answered.
 */

const localBuckets = new Map();

// Keep the in-process fallback from growing without bound. `.unref()` so the
// timer never keeps a short-lived lambda (or the test runner) alive.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of localBuckets) {
    if (bucket.resetAt <= now) localBuckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

export function localHit(key, windowMs) {
  const now = Date.now();
  const bucket = localBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    const resetAt = now + windowMs;
    localBuckets.set(key, { count: 1, resetAt });
    return { count: 1, resetAt };
  }
  bucket.count += 1;
  return { count: bucket.count, resetAt: bucket.resetAt };
}

export function clearLocal(key) {
  localBuckets.delete(key);
}

// When the shared store cannot be reached, stop retrying for a short while.
// Otherwise every request pays the pool's connection timeout and logs a line.
const RETRY_AFTER_MS = 30 * 1000;
let sharedStoreDownUntil = 0;
let warnedOnce = false;

function markSharedStoreDown(error) {
  sharedStoreDownUntil = Date.now() + RETRY_AFTER_MS;
  if (!warnedOnce) {
    warnedOnce = true;
    console.warn(
      'Shared rate limit store unavailable, falling back to per-process counters:',
      error.message
    );
  }
}

/**
 * Count one hit for `key` in the shared store.
 * Falls back to the local Map if the database is unavailable, so the limiter
 * degrades to its previous (per-instance) behaviour instead of returning 500.
 */
export async function hit(key, windowMs) {
  if (Date.now() < sharedStoreDownUntil) return localHit(key, windowMs);

  try {
    const { rows } = await query('select * from public.rate_limit_hit($1, $2)', [key, windowMs]);
    if (!rows[0]) return localHit(key, windowMs);
    return { count: Number(rows[0].hit_count), resetAt: new Date(rows[0].window_reset_at).getTime() };
  } catch (error) {
    // The bucket table/function arrives with 019_rate_limits.sql. Until that
    // migration is applied (or if the database is down entirely), keep working
    // with the in-memory counter rather than failing public endpoints.
    markSharedStoreDown(error);
    return localHit(key, windowMs);
  }
}

/** Forget a key in both stores (used after a successful sign-in). */
export async function clear(key) {
  clearLocal(key);
  try {
    await query('delete from public.rate_limit_buckets where bucket_key = $1', [key]);
  } catch {
    // Best-effort: the local bucket is already cleared, which is what matters
    // for the instance that handled the successful sign-in.
  }
}

/** Drop expired rows; called opportunistically so the table stays small. */
export async function prune() {
  try {
    await query('delete from public.rate_limit_buckets where reset_at <= now()');
  } catch {
    // Best-effort housekeeping only.
  }
}
