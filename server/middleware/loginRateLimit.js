import { hit, clear, prune } from '../lib/rateLimitStore.js';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function keyFor(req, email) {
  return `login:${req.ip}:${String(email || '').toLowerCase()}`;
}

/**
 * Counts every sign-in attempt per IP + email in the shared store and rejects
 * once the window is over budget, before the password check runs.
 *
 * The counter lives in Postgres so the lockout survives across serverless
 * instances: a per-process Map reset itself whenever a request landed on a fresh
 * lambda, which made "5 attempts" effectively unbounded. A successful sign-in
 * calls `clearLoginFailures` so normal users are never locked out.
 */
export async function loginRateLimit(req, res, next) {
  try {
    const { count, resetAt } = await hit(keyFor(req, req.body?.email), WINDOW_MS);

    if (count > MAX_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      const error = new Error(
        `Too many sign-in attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`
      );
      error.status = 429;
      return next(error);
    }

    // Opportunistic housekeeping so the bucket table does not grow forever.
    if (Math.random() < 0.05) prune();

    return next();
  } catch (error) {
    return next(error);
  }
}

/** Forget the attempts for this IP + email after a successful sign-in. */
export async function clearLoginFailures(req, email) {
  await clear(keyFor(req, email));
}
