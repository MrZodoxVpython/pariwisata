import crypto from 'node:crypto';

/**
 * NOWPayments hosted-invoice client (Bitcoin only).
 *
 * DOKU has no Bitcoin channel, so Bitcoin is settled through NOWPayments:
 * we create an invoice, send the guest to the hosted page, and NOWPayments
 * calls our IPN webhook once the transfer is confirmed on-chain.
 *
 * Docs: https://documenter.getpostman.com/view/7907941/S1a32n38
 *
 * Two different secrets are involved and they are NOT interchangeable:
 *   - NOWPAYMENTS_API_KEY    -> sent as `x-api-key` on every API call
 *   - NOWPAYMENTS_IPN_SECRET -> verifies the `x-nowpayments-sig` header
 *
 * IPN signature: HMAC-SHA512 over the JSON body with every object's keys
 * sorted (recursively), hex-encoded. It must be computed over the exact bytes
 * NOWPayments sent, so the route uses `req.rawBody`.
 */

const DEFAULT_BASE = 'https://api.nowpayments.io/v1';

/** Public method name stored in `payments.payment_method`. */
export const NOWPAYMENTS_METHOD = 'bitcoin';

function env(name, fallback = '') {
  const value = process.env[name];
  return value == null || value === '' ? fallback : String(value).trim();
}

export function nowpaymentsConfig() {
  const apiKey = env('NOWPAYMENTS_API_KEY');
  const ipnSecret = env('NOWPAYMENTS_IPN_SECRET');
  const baseUrl = env('NOWPAYMENTS_API_BASE', DEFAULT_BASE).replace(/\/$/, '');
  return {
    apiKey,
    ipnSecret,
    baseUrl,
    // An invoice needs the API key; the IPN secret is only needed to confirm
    // one. Treat the method as available once the key is present so a missing
    // IPN secret cannot hide Bitcoin entirely — the callback route reports it.
    configured: Boolean(apiKey),
  };
}

export function isNowPaymentsConfigured() {
  return nowpaymentsConfig().configured;
}

/** Short, non-reversible tag for comparing config across deployments. */
function fingerprint(value) {
  if (!value) return null;
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

/** Non-secret summary for the health endpoint. */
export function nowpaymentsConfigSummary() {
  const config = nowpaymentsConfig();
  return {
    provider: 'nowpayments',
    configured: config.configured,
    baseUrl: config.baseUrl,
    apiKeySet: Boolean(config.apiKey),
    apiKeyFingerprint: fingerprint(config.apiKey),
    ipnSecretSet: Boolean(config.ipnSecret),
    ipnSecretFingerprint: fingerprint(config.ipnSecret),
    envNames: Object.keys(process.env)
      .filter((name) => /^NOWPAYMENTS/i.test(name))
      .sort(),
  };
}

/** NOWPayments statuses that mean "money arrived". */
const PAID_STATUSES = new Set(['finished']);

/** Statuses that mean the invoice is still open. */
const PENDING_STATUSES = new Set([
  'waiting',
  'confirming',
  'confirmed',
  'sending',
  'partially_paid',
]);

/**
 * Maps a NOWPayments status to our local payment status.
 *
 * `partially_paid` stays pending on purpose: less than the invoiced amount
 * arrived, so it must never confirm a booking automatically. `refunded` returns
 * null because a refund must not downgrade a row that was already paid.
 */
export function mapStatus(npStatus) {
  const status = String(npStatus || '').toLowerCase();
  if (PAID_STATUSES.has(status)) return 'paid';
  if (PENDING_STATUSES.has(status)) return 'pending';
  if (status === 'failed') return 'failed';
  if (status === 'expired') return 'expired';
  return null;
}

/**
 * Recursively sorts object keys so the signature does not depend on the order
 * the JSON happened to be serialised in.
 */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortKeys(value[key]);
        return acc;
      }, {});
  }
  return value;
}

/** HMAC-SHA512 of the key-sorted JSON body, hex encoded. */
export function ipnSignature(rawBody, ipnSecret) {
  if (!ipnSecret) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const sorted = JSON.stringify(sortKeys(parsed));
  return crypto.createHmac('sha512', ipnSecret).update(sorted).digest('hex');
}

/**
 * Verifies the `x-nowpayments-sig` header against the raw request body.
 * Returns false when the secret is missing, the body is not JSON, or the
 * signature does not match.
 */
export function verifyIpnSignature(rawBody, receivedSignature) {
  const config = nowpaymentsConfig();
  if (!config.ipnSecret) return false;
  if (!receivedSignature) return false;

  const expected = ipnSignature(rawBody, config.ipnSecret);
  if (!expected) return false;

  const a = Buffer.from(String(receivedSignature).toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function apiRequest(path, { method = 'GET', body } = {}) {
  const config = nowpaymentsConfig();
  if (!config.apiKey) {
    const error = new Error('NOWPayments is not configured.');
    error.status = 503;
    throw error;
  }

  const response = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers: {
      'x-api-key': config.apiKey,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* keep raw text below */
  }

  if (!response.ok) {
    const detail =
      data?.message ||
      data?.error ||
      (typeof data === 'object' ? JSON.stringify(data).slice(0, 200) : text.slice(0, 200));
    const error = new Error(`NOWPayments HTTP ${response.status}: ${detail || 'request failed'}`);
    error.status = response.status;
    error.nowpayments = data;
    throw error;
  }

  return data;
}

/**
 * Creates a hosted invoice. Returns the raw NOWPayments payload, whose
 * `invoice_url` is where the guest is sent.
 */
export async function createInvoice({
  amountIdr,
  orderId,
  description,
  ipnUrl,
  successUrl,
  cancelUrl,
}) {
  const priceAmount = Number(amountIdr);
  if (!Number.isFinite(priceAmount) || priceAmount <= 0) {
    const error = new Error('Invalid invoice amount.');
    error.status = 400;
    throw error;
  }

  return apiRequest('/invoice', {
    method: 'POST',
    body: {
      price_amount: priceAmount,
      price_currency: 'idr',
      pay_currency: 'btc',
      order_id: orderId,
      order_description: description,
      ipn_callback_url: ipnUrl,
      success_url: successUrl,
      cancel_url: cancelUrl,
    },
  });
}

/** Authoritative status for one NOWPayments payment id. */
export async function getPaymentStatus(npPaymentId) {
  if (!npPaymentId) {
    const error = new Error('Missing NOWPayments payment id.');
    error.status = 400;
    throw error;
  }
  return apiRequest(`/payment/${encodeURIComponent(npPaymentId)}`);
}

/** Minimum BTC amount NOWPayments accepts for an IDR order, in IDR. */
export async function minimumIdrAmount() {
  const data = await apiRequest('/min-amount?currency_from=btc&currency_to=idr');
  const min = Number(data?.min_amount);
  return Number.isFinite(min) ? min : null;
}
