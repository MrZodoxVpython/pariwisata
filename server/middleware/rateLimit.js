import { httpError } from '../lib/http.js';
import { hit, prune } from '../lib/rateLimitStore.js';

/**
 * Fixed-window limiter for public write endpoints.
 *
 * Counters live in Postgres (see lib/rateLimitStore.js) so the limit still holds
 * when the app runs as several serverless instances; if the database is not
 * reachable the store falls back to a per-process Map.
 *
 * `skip` lets a caller bypass the check for trusted origins (e.g. server-to-
 * server callbacks with a verified signature), and `key` overrides the default
 * `${ip}:${path}` grouping.
 */
export function rateLimit({ windowMs = 10 * 60 * 1000, max = 20, skip, key } = {}) {
  return async (req, res, next) => {
    try {
      if (typeof skip === 'function' && (await skip(req))) return next();

      const bucketKey = typeof key === 'function' ? key(req) : `${req.ip}:${req.method}:${req.path}`;
      const { count, resetAt } = await hit(bucketKey, windowMs);

      // Cheap housekeeping: roughly one request in fifty sweeps expired rows.
      if (Math.random() < 0.02) prune();

      if (count > max) {
        const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        return next(httpError(429, 'Too many requests. Please try again later.'));
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
