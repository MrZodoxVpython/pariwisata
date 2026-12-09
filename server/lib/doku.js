import crypto from 'node:crypto';

/**
 * Minimal DOKU Checkout (hosted payment page) client.
 *
 * One integration covers every channel the site offers:
 *   - QRIS            -> payment_method_types: ["QRIS"]
 *   - Bank transfer   -> a list of VIRTUAL_ACCOUNT_* channels
 *   - Credit card     -> payment_method_types: ["CREDIT_CARD"]
 *
 * Docs: https://developers.doku.com/accept-payments/doku-checkout
 *
 * Signature (non-SNAP, HMAC-SHA256, base64):
 *   digest    = base64(sha256(rawJsonBody))          // POST only
 *   stringToSign =
 *     "Client-Id:<id>\nRequest-Id:<uuid>\nRequest-Timestamp:<iso8601>\n"
 *     "Request-Target:<path>\nDigest:<digest>"        // Digest line omitted for GET
 *   signature = "HMACSHA256=" + base64(hmacSha256(stringToSign, secretKey))
 *
 * The secret key never leaves the server.
 */

const SANDBOX_BASE = 'https://api-sandbox.doku.com';
const PRODUCTION_BASE = 'https://api.doku.com';

export const PAYMENT_METHODS = {
  qris: 'qris',
  atm_bersama: 'atm_bersama',
  card: 'card',
};

/** Virtual Account channels offered for the "bank transfer" option. */
const VA_CHANNELS = [
  'VIRTUAL_ACCOUNT_BCA',
  'VIRTUAL_ACCOUNT_BANK_MANDIRI',
  'VIRTUAL_ACCOUNT_BRI',
  'VIRTUAL_ACCOUNT_BNI',
  'VIRTUAL_ACCOUNT_BANK_PERMATA',
  'VIRTUAL_ACCOUNT_BANK_CIMB',
  'VIRTUAL_ACCOUNT_DOKU',
];

function env(name, fallback = '') {
  const value = process.env[name];
  return value == null || value === '' ? fallback : String(value).trim();
}

export function dokuConfig() {
  const clientId = env('DOKU_CLIENT_ID');
  const secretKey = env('DOKU_SECRET_KEY');
  const mode = env('DOKU_MODE', 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
  return {
    clientId,
    secretKey,
    mode,
    baseUrl: mode === 'production' ? PRODUCTION_BASE : SANDBOX_BASE,
    configured: Boolean(clientId && secretKey),
    expiryMinutes: Number(env('DOKU_EXPIRY_MINUTES', '60')) || 60,
  };
}

export function isDokuConfigured() {
  return dokuConfig().configured;
}

/** Short, non-reversible tag for comparing config across deployments. */
function fingerprint(value) {
  if (!value) return null;
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

/**
 * Non-secret summary for health checks. Reports whether each env var reached
 * the running deployment without exposing the client id or secret key.
 */
export function paymentConfigSummary() {
  const config = dokuConfig();
  return {
    provider: 'doku',
    configured: config.configured,
    mode: config.mode,
    baseUrl: config.baseUrl,
    clientIdSet: Boolean(config.clientId),
    clientIdFingerprint: fingerprint(config.clientId),
    secretKeySet: Boolean(config.secretKey),
    keyFingerprint: fingerprint(config.secretKey),
    appBaseUrl: env('APP_BASE_URL', '(unset)'),
    expiryMinutes: config.expiryMinutes,
    // Names only, never values. A typo such as `DOKU_CLIENTID` shows up here
    // as a name we do not expect, which separates "env not injected" from
    // "env injected under a misspelled key".
    envNames: Object.keys(process.env)
      .filter((name) => /^DOKU/i.test(name))
      .sort(),
  };
}

/**
 * True when DOKU refused the request because the channel is not enabled for
 * this merchant.
 *
 * The signature was already accepted, so this is an account configuration
 * problem (the channel is inactive in the DOKU Back Office), not a bug in the
 * request. The guest cannot fix it, so the route turns it into a friendly
 * "pick another method" message instead of leaking DOKU's wording.
 */
export function isChannelInactiveError(error) {
  const candidates = [
    error?.message,
    error?.doku?.message,
    error?.doku?.error?.message,
    ...(Array.isArray(error?.doku?.error_messages) ? error.doku.error_messages : []),
  ];
  return candidates.some((text) => /channel\s+is\s+inactive/i.test(String(text || '')));
}

/** DOKU payment method types for one of our public method names. */
export function paymentMethodTypesFor(method) {
  if (method === PAYMENT_METHODS.qris) return ['QRIS'];
  if (method === PAYMENT_METHODS.atm_bersama) return [...VA_CHANNELS];
  if (method === PAYMENT_METHODS.card) return ['CREDIT_CARD'];
  return null;
}

/**
 * DOKU only accepts a narrow ASCII set in request fields: a-z A-Z 0-9 and
 * `. - / + , = _ : ' @ % ( )` plus space. Anything else (em dash, curly quote,
 * emoji, accented letters, newline) is rejected with
 * "Invalid character, allowed only a-z A-Z 0-9 ...". Booking titles are free
 * text, so normalise them before they reach a request.
 */
const DOKU_ALLOWED = /[^a-zA-Z0-9 .\-/+,=_:'@%()]/g;

export function toDokuText(value, maxLength = 255) {
  return String(value ?? '')
    // Whitespace first so a newline becomes a space instead of gluing two
    // words together, then strip, then collapse the gap an em dash leaves.
    .replace(/\s+/g, ' ')
    .replace(DOKU_ALLOWED, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** base64(sha256(body)) — the Digest header component for POST requests. */
export function digest(rawBody) {
  return crypto.createHash('sha256').update(rawBody || '').digest('base64');
}

/**
 * Build the Signature header value.
 * `digestValue` is omitted for GET requests (DOKU does not sign a body there).
 */
export function signature({ clientId, requestId, timestamp, target, digestValue, secretKey }) {
  const lines = [
    `Client-Id:${clientId}`,
    `Request-Id:${requestId}`,
    `Request-Timestamp:${timestamp}`,
    `Request-Target:${target}`,
  ];
  if (digestValue) lines.push(`Digest:${digestValue}`);
  const stringToSign = lines.join('\n');
  const hmac = crypto.createHmac('sha256', secretKey).update(stringToSign).digest('base64');
  return `HMACSHA256=${hmac}`;
}

/** ISO-8601 UTC with second precision, e.g. 2020-08-11T08:45:42Z. */
function isoTimestamp() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Parse DOKU's `expired_date` (yyyyMMddHHmmss, UTC+7) into a JS Date.
 * Returns null when the value is missing or malformed.
 */
export function parseExpiredDate(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  // The wall-clock time is UTC+7, so subtract 7 hours to get the real instant.
  const utcMs = Date.UTC(y, mo - 1, d, h, mi, s) - 7 * 60 * 60 * 1000;
  const date = new Date(utcMs);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function request(method, path, { body, target } = {}) {
  const config = dokuConfig();
  if (!config.configured) {
    const error = new Error('DOKU is not configured (DOKU_CLIENT_ID / DOKU_SECRET_KEY).');
    error.status = 503;
    throw error;
  }

  const requestId = crypto.randomUUID();
  const timestamp = isoTimestamp();
  const rawBody = body ? JSON.stringify(body) : '';
  const digestValue = method === 'POST' ? digest(rawBody) : null;
  const signatureValue = signature({
    clientId: config.clientId,
    requestId,
    timestamp,
    target: target || path,
    digestValue,
    secretKey: config.secretKey,
  });

  const headers = {
    'Client-Id': config.clientId,
    'Request-Id': requestId,
    'Request-Timestamp': timestamp,
    Signature: signatureValue,
  };
  if (method === 'POST') headers['Content-Type'] = 'application/json';

  const response = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers,
    body: method === 'POST' ? rawBody : undefined,
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    // DOKU is not consistent about the error envelope: some endpoints return
    // `error_messages`, others `message`, and a gateway/proxy failure can come
    // back as HTML or an empty body. Build a message that always carries the
    // HTTP status and a short snippet, so a bad key is distinguishable from a
    // disabled channel without reading the function logs.
    const messages = data?.error_messages || data?.message || data?.error?.message;
    const detail = Array.isArray(messages) ? messages.join('; ') : messages;
    const snippet = !detail && data?.raw ? String(data.raw).replace(/\s+/g, ' ').slice(0, 200) : '';
    const message = detail || snippet || `DOKU HTTP ${response.status}`;
    const error = new Error(`DOKU HTTP ${response.status}: ${message}`);
    error.status = 502;
    error.doku = data;
    throw error;
  }

  return data;
}

/**
 * Create a DOKU Checkout session and return the hosted payment page URL.
 *
 * Returns { paymentUrl, tokenId, expiredDate, sessionId, amount, invoiceNumber }.
 */
export async function createCheckout({
  invoiceNumber,
  amount,
  method,
  customer,
  returnUrl,
  notificationUrl,
  itemName,
}) {
  const config = dokuConfig();
  if (!config.configured) {
    const error = new Error('DOKU is not configured (DOKU_CLIENT_ID / DOKU_SECRET_KEY).');
    error.status = 503;
    throw error;
  }

  const methodTypes = paymentMethodTypesFor(method);
  if (!methodTypes) {
    const error = new Error(`Unsupported payment method: ${method}`);
    error.status = 400;
    throw error;
  }

  const paymentAmount = Math.round(Number(amount));
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    const error = new Error('Payment amount must be a positive integer.');
    error.status = 400;
    throw error;
  }

  const body = {
    order: {
      amount: paymentAmount,
      invoice_number: invoiceNumber,
      currency: 'IDR',
      // "Back to merchant" button on the checkout page.
      callback_url: returnUrl,
      callback_url_result: returnUrl,
      auto_redirect: true,
      line_items: [
        {
          id: invoiceNumber,
          name: toDokuText(itemName || 'Canyoning Bali booking'),
          quantity: 1,
          price: paymentAmount,
        },
      ],
    },
    payment: {
      payment_due_date: config.expiryMinutes,
      payment_method_types: methodTypes,
    },
    additional_info: notificationUrl ? { override_notification_url: notificationUrl } : {},
  };

  if (customer) {
    body.customer = {};
    if (customer.id) body.customer.id = String(customer.id).slice(0, 50);
    // Guest names are free text too, so they hit the same character rule.
    if (customer.name) body.customer.name = toDokuText(customer.name);
    if (customer.email) body.customer.email = toDokuText(customer.email, 128);
    if (customer.phone) body.customer.phone = String(customer.phone).replace(/[^\d]/g, '').slice(0, 16);
  }

  const data = await request('POST', '/checkout/v1/payment', { body });
  const payment = data?.response?.payment || {};

  return {
    paymentUrl: payment.url || null,
    tokenId: payment.token_id || null,
    expiredDate: payment.expired_date || null,
    sessionId: data?.response?.order?.session_id || null,
    amount: paymentAmount,
    invoiceNumber,
    methodTypes,
    raw: data,
  };
}

/**
 * Ask DOKU for the authoritative status of an order.
 * Returns { status, channel, amount, invoiceNumber, cardMasked, raw }.
 */
export async function checkTransaction(invoiceNumber) {
  const path = `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`;
  const data = await request('GET', path, { target: path });
  return {
    status: data?.transaction?.status || null,
    channel: data?.channel?.id || null,
    amount: data?.order?.amount != null ? Number(data.order.amount) : null,
    invoiceNumber: data?.order?.invoice_number || invoiceNumber,
    cardMasked: data?.card_payment?.masked_card_number || null,
    raw: data,
  };
}

/**
 * Verify the configured credentials against DOKU without creating anything.
 *
 * Signs a GET for a synthetic order id. DOKU never creates an order on a
 * status lookup, so this is safe to run against production:
 *   404                       -> credentials accepted (order does not exist)
 *   invalid_signature (400)   -> Client-Id known, Secret Key does not match
 *   invalid_client_id (400)   -> Client-Id not registered in this environment
 *
 * Returns { ok, status, code, message, baseUrl, mode }.
 */
export async function probeCredentials() {
  const config = dokuConfig();
  const invoiceNumber = `PROBE${Date.now().toString(36).toUpperCase()}`;
  const path = `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`;
  const requestId = crypto.randomUUID();
  const timestamp = isoTimestamp();

  const response = await fetch(`${config.baseUrl}${path}`, {
    method: 'GET',
    headers: {
      'Client-Id': config.clientId,
      'Request-Id': requestId,
      'Request-Timestamp': timestamp,
      Signature: signature({
        clientId: config.clientId,
        requestId,
        timestamp,
        target: path,
        digestValue: null,
        secretKey: config.secretKey,
      }),
    },
  });

  const text = await response.text();
  let code = null;
  let message = text.slice(0, 200);
  try {
    const data = JSON.parse(text);
    code = data?.error?.code || null;
    const detail = data?.error_messages || data?.message || data?.error?.message;
    if (detail) message = Array.isArray(detail) ? detail.join('; ') : detail;
  } catch {
    /* keep the raw snippet */
  }

  return {
    ok: response.status === 404 || code === 'invalid_signature',
    status: response.status,
    code,
    message,
    baseUrl: config.baseUrl,
    mode: config.mode,
  };
}

/**
 * Verify an incoming DOKU HTTP notification.
 *
 * DOKU signs the raw JSON body and the path of OUR notification URL, so the
 * caller must pass the untouched raw body (see `req.rawBody` in app.js) and the
 * request path exactly as configured (e.g. "/api/payments/callback").
 */
export function verifyNotification({ headers, rawBody, path }) {
  const config = dokuConfig();
  if (!config.configured) return false;

  const header = (name) => {
    const value = headers?.[name] ?? headers?.[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  };

  const clientId = header('Client-Id');
  const requestId = header('Request-Id');
  const timestamp = header('Request-Timestamp');
  const received = header('Signature');
  if (!clientId || !requestId || !timestamp || !received) return false;

  const expected = signature({
    clientId,
    requestId,
    timestamp,
    target: path,
    digestValue: digest(rawBody || ''),
    secretKey: config.secretKey,
  });

  const a = Buffer.from(String(received));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
