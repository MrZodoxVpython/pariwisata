import crypto from 'node:crypto';

export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export function httpError(status, message, details, code) {
  const error = new Error(message);
  error.status = status;
  error.details = details;
  // A stable, machine-readable tag the client can branch on without parsing
  // the human-readable message (e.g. CHANNEL_INACTIVE).
  if (code) error.code = code;
  // Marks the message as deliberate and safe to show to the client, even for
  // 5xx. Without it the global handler replaces every 5xx body with a generic
  // string, which hid actionable gateway errors such as DOKU's rejection text.
  error.expose = true;
  return error;
}

export function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export function cleanString(value, maxLength = 2000) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

/**
 * True only for a real calendar date in YYYY-MM-DD form.
 *
 * Date.parse() silently rolls 2026-02-30 over to 2026-03-02, so a shape check
 * alone is not enough: the parsed value has to round-trip back to the input.
 * Without this, an impossible date reaches Postgres and the driver answers with
 * `date/time field value out of range`, which used to surface as a 500.
 */
export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Constant-time string comparison for shared secrets (admin token, cron secret).
 *
 * A plain `===` exits on the first differing byte, so its running time leaks how
 * many leading characters matched. crypto.timingSafeEqual requires equal-length
 * buffers, so compare digests: fixed length regardless of the input.
 */
export function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const right = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(left, right);
}
