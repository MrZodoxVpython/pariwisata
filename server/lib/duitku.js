import crypto from 'node:crypto';

/**
 * Minimal Duitku API v2 client.
 *
 * Only the two payment channels the site offers are used here:
 *   - QRIS          (paymentMethod from DUITKU_QRIS_METHOD, default "SQ")
 *   - ATM Bersama   (paymentMethod "A1")
 *
 * Docs: https://docs.duitku.com/api/en/
 *
 * Signatures (HMAC-SHA256, lowercase hex):
 *   Inquiry  : merchantCode + merchantOrderId + paymentAmount + email + paymentMethod
 *   Callback : merchantCode + amount + merchantOrderId + reference + paymentCode
 *              + resultCode + publisherOrderId
 *   Status   : merchantCode + merchantOrderId
 *
 * The API key never leaves the server.
 */

const SANDBOX_BASE = 'https://sandbox.duitku.com/webapi/api/merchant';
const PRODUCTION_BASE = 'https://passport.duitku.com/webapi/api/merchant';

export const PAYMENT_METHODS = {
  qris: 'qris',
  atm_bersama: 'atm_bersama',
};

function env(name, fallback = '') {
  const value = process.env[name];
  return value == null || value === '' ? fallback : String(value).trim();
}

export function duitkuConfig() {
  const merchantCode = env('DUITKU_MERCHANT_CODE');
  const apiKey = env('DUITKU_API_KEY');
  const mode = env('DUITKU_MODE', 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
  const baseUrl = mode === 'production' ? PRODUCTION_BASE : SANDBOX_BASE;
  return {
    merchantCode,
    apiKey,
    mode,
    baseUrl,
    configured: Boolean(merchantCode && apiKey),
    qrisMethod: env('DUITKU_QRIS_METHOD', 'SQ'),
    atmBersamaMethod: env('DUITKU_ATM_BERSAMA_METHOD', 'A1'),
    expiryMinutes: Number(env('DUITKU_EXPIRY_MINUTES', '60')) || 60,
  };
}

export function isDuitkuConfigured() {
  return duitkuConfig().configured;
}

/**
 * Non-secret summary for health checks. Reports whether each payment env var
 * reached the running deployment without exposing the merchant code or key.
 * `keyFingerprint` is a short SHA-256 prefix so deployments can be compared
 * without revealing the key.
 */
export function paymentConfigSummary() {
  const config = duitkuConfig();
  return {
    configured: config.configured,
    mode: config.mode,
    merchantCodeSet: Boolean(config.merchantCode),
    merchantCodeFingerprint: fingerprint(config.merchantCode),
    apiKeySet: Boolean(config.apiKey),
    keyFingerprint: fingerprint(config.apiKey),
    appBaseUrl: env('APP_BASE_URL', '(unset)'),
    qrisMethod: config.qrisMethod,
    atmBersamaMethod: config.atmBersamaMethod,
    expiryMinutes: config.expiryMinutes,
  };
}

/** Short, non-reversible tag for comparing config across deployments. */
function fingerprint(value) {
  if (!value) return null;
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

/**
 * List the payment channels that are actually enabled for this merchant, as
 * reported by Duitku. Read-only. Returns [{ code, name }] so callers can pick a
 * valid `paymentMethod` instead of guessing.
 */
export async function listPaymentChannels() {
  const config = duitkuConfig();
  if (!config.configured) {
    const error = new Error('Duitku is not configured.');
    error.status = 503;
    throw error;
  }

  const datetime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const amount = 10000;
  const signature = hmac(`${config.merchantCode}${amount}${datetime}`, config.apiKey);

  const response = await fetch(`${config.baseUrl}/paymentmethod/getpaymentmethod`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      merchantcode: config.merchantCode,
      amount,
      datetime,
      signature,
    }),
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message = data?.responseMessage || data?.Message || data?.message || `Duitku HTTP ${response.status}`;
    const error = new Error(message);
    error.status = 502;
    error.duitku = data;
    throw error;
  }

  const channels = Array.isArray(data?.paymentFee) ? data.paymentFee : [];
  return channels.map((channel) => ({
    code: channel.paymentMethod || null,
    name: channel.paymentName || null,
    totalFee: channel.totalFee != null ? Number(channel.totalFee) : null,
  }));
}

/** Map our public method name to the Duitku payment code. */
export function paymentCodeFor(method) {
  const config = duitkuConfig();
  if (method === PAYMENT_METHODS.qris) return config.qrisMethod;
  if (method === PAYMENT_METHODS.atm_bersama) return config.atmBersamaMethod;
  return null;
}

/**
 * Preferred QRIS channel codes, most specific first. `SP` (ShopeePay QRIS) is
 * the most widely enabled these days; `NQ` (Nobu) and `SQ` (Nusapay) are
 * alternatives. Which ones exist depends on the Duitku project settings.
 */
const QRIS_CHANNEL_PREFERENCE = ['SQ', 'SP', 'NQ'];

/**
 * Resolve a usable payment code for a method.
 *
 * Starts from the configured code. If Duitku reports that channel as
 * unavailable, falls back to another enabled channel of the same family so a
 * routine dashboard change cannot take payments down.
 *
 * Returns { code, fellBack, available: [codes] }.
 */
export async function resolvePaymentCode(method, { allowFallback = true } = {}) {
  const configured = paymentCodeFor(method);
  if (!configured) return { code: null, fellBack: false, available: [] };
  if (!allowFallback) return { code: configured, fellBack: false, available: [] };

  const channels = await listPaymentChannels();
  const available = channels.map((channel) => channel.code).filter(Boolean);
  if (available.includes(configured)) {
    return { code: configured, fellBack: false, available };
  }

  const fallback =
    method === PAYMENT_METHODS.qris
      ? QRIS_CHANNEL_PREFERENCE.find((code) => available.includes(code)) || available.find(isQrisChannel)
      : null;

  if (fallback) return { code: fallback, fellBack: true, available };
  return { code: configured, fellBack: false, available };
}

/** Channel codes that Duitku treats as QRIS. */
function isQrisChannel(code) {
  return QRIS_CHANNEL_PREFERENCE.includes(code);
}

function hmac(stringToSign, apiKey) {
  return crypto.createHmac('sha256', apiKey).update(stringToSign).digest('hex');
}

export function inquirySignature({ merchantCode, merchantOrderId, paymentAmount, email, paymentMethod }, apiKey) {
  return hmac(
    `${merchantCode}${merchantOrderId}${paymentAmount}${email}${paymentMethod}`,
    apiKey
  );
}

export function callbackSignature(
  { merchantCode, amount, merchantOrderId, reference, paymentCode, resultCode, publisherOrderId },
  apiKey
) {
  return hmac(
    `${merchantCode}${amount}${merchantOrderId}${reference}${paymentCode}${resultCode}${publisherOrderId || ''}`,
    apiKey
  );
}

export function statusSignature({ merchantCode, merchantOrderId }, apiKey) {
  return hmac(`${merchantCode}${merchantOrderId}`, apiKey);
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    const message = data?.statusMessage || data?.Message || data?.message || `Duitku HTTP ${response.status}`;
    const error = new Error(message);
    error.status = 502;
    error.duitku = data;
    throw error;
  }
  return data;
}

/**
 * Create a Duitku transaction (inquiry).
 * Returns { reference, paymentUrl, vaNumber, qrString, amount, statusCode, statusMessage }.
 */
export async function createTransaction({
  merchantOrderId,
  amount,
  method,
  productDetails,
  email,
  phoneNumber,
  customerName,
  callbackUrl,
  returnUrl,
  itemDetails,
}) {
  const config = duitkuConfig();
  if (!config.configured) {
    const error = new Error('Duitku is not configured (DUITKU_MERCHANT_CODE / DUITKU_API_KEY).');
    error.status = 503;
    throw error;
  }

  const configuredMethod = paymentCodeFor(method);
  if (!configuredMethod) {
    const error = new Error(`Unsupported payment method: ${method}`);
    error.status = 400;
    throw error;
  }

  // Pick a channel that is actually enabled. If the configured one is turned
  // off in the Duitku dashboard, fall back to another channel of the same
  // family so payments keep working.
  const resolved = await resolvePaymentCode(method).catch(() => ({
    code: configuredMethod,
    fellBack: false,
    available: [],
  }));
  const paymentMethod = resolved.code;

  const paymentAmount = Math.round(Number(amount));
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    const error = new Error('Payment amount must be a positive integer.');
    error.status = 400;
    throw error;
  }

  // Duitku expiry limits differ per channel: QRIS tops out at 60 minutes while
  // ATM Bersama virtual accounts allow a full day.
  const expiryPeriod = method === PAYMENT_METHODS.qris
    ? Math.min(config.expiryMinutes, 60)
    : Math.min(config.expiryMinutes, 1440);

  const safeEmail = email || 'guest@canyoningbali.com';
  const name = (customerName || 'Canyoning Bali Guest').trim();
  const [firstName, ...rest] = name.split(/\s+/);
  const lastName = rest.join(' ') || 'Guest';

  const signature = inquirySignature(
    {
      merchantCode: config.merchantCode,
      merchantOrderId,
      paymentAmount,
      email: safeEmail,
      paymentMethod,
    },
    config.apiKey
  );

  const payload = {
    merchantCode: config.merchantCode,
    paymentAmount,
    paymentMethod,
    merchantOrderId,
    productDetails: (productDetails || 'Canyoning Bali booking').slice(0, 255),
    email: safeEmail,
    phoneNumber: phoneNumber || '',
    customerVaName: name.slice(0, 20),
    itemDetails: itemDetails || [
      { name: (productDetails || 'Canyoning Bali booking').slice(0, 255), price: paymentAmount, quantity: 1 },
    ],
    customerDetail: {
      firstName,
      lastName,
      email: safeEmail,
      phoneNumber: phoneNumber || '',
    },
    callbackUrl,
    returnUrl,
    signature,
    expiryPeriod,
    signatureVersion: '2',
  };

  const data = await postJson(`${config.baseUrl}/v2/inquiry`, payload);

  if (data?.statusCode && data.statusCode !== '00') {
    const error = new Error(data.statusMessage || 'Duitku rejected the transaction.');
    error.status = 502;
    error.duitku = data;
    throw error;
  }

  return {
    reference: data?.reference || null,
    paymentUrl: data?.paymentUrl || null,
    vaNumber: data?.vaNumber || null,
    qrString: data?.qrString || null,
    amount: Number(data?.amount || paymentAmount),
    statusCode: data?.statusCode || null,
    statusMessage: data?.statusMessage || null,
    paymentCode: paymentMethod,
    fellBackFrom: resolved.fellBack ? configuredMethod : null,
    raw: data,
  };
}

/** Verify an incoming callback signature (v2). */
export function verifyCallback(payload) {
  const config = duitkuConfig();
  if (!config.configured) return false;
  const expected = callbackSignature(
    {
      merchantCode: payload.merchantCode,
      amount: payload.amount,
      merchantOrderId: payload.merchantOrderId,
      reference: payload.reference,
      paymentCode: payload.paymentCode,
      resultCode: payload.resultCode,
      publisherOrderId: payload.publisherOrderId,
    },
    config.apiKey
  );
  const received = String(payload.signature || '').toLowerCase();
  if (!received || received.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

/** Ask Duitku for the authoritative status of an order. */
export async function checkTransaction(merchantOrderId) {
  const config = duitkuConfig();
  if (!config.configured) {
    const error = new Error('Duitku is not configured.');
    error.status = 503;
    throw error;
  }
  const signature = statusSignature(
    { merchantCode: config.merchantCode, merchantOrderId },
    config.apiKey
  );
  return postJson(`${config.baseUrl}/transactionStatus`, {
    merchantCode: config.merchantCode,
    merchantOrderId,
    signature,
  });
}

/**
 * Diagnostic for "Wrong signature" rejections.
 *
 * When Duitku rejects a request signature, the cause is one of:
 *   - the merchant code and API key come from different environments, or
 *   - the API key does not belong to that merchant code (e.g. an old key), or
 *   - the merchant code itself does not exist on that host.
 *
 * This probes the read-only payment-method endpoint on both hosts and classifies
 * the answer by HTTP status:
 *   200 -> credentials work here
 *   403 -> merchant exists but the API key does not match it
 *   404 -> merchant code unknown on this host
 *
 * Returns { accepted, results } and never includes the merchant code or API key.
 */
export async function diagnoseCredentials() {
  const config = duitkuConfig();
  if (!config.configured) return { accepted: null, results: [] };

  const datetime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const amount = 10000;
  const signature = hmac(`${config.merchantCode}${amount}${datetime}`, config.apiKey);

  const results = [];
  let accepted = null;

  for (const [name, base] of Object.entries({ sandbox: SANDBOX_BASE, production: PRODUCTION_BASE })) {
    try {
      const response = await fetch(`${base}/paymentmethod/getpaymentmethod`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchantcode: config.merchantCode,
          amount,
          datetime,
          signature,
        }),
      });
      const text = await response.text();
      let message = text.slice(0, 120);
      try {
        const data = JSON.parse(text);
        message = data.responseMessage || data.Message || data.message || message;
      } catch {
        /* keep raw text */
      }

      const ok = response.status === 200;
      const merchantFound = ok || response.status === 403 || /signature/i.test(message);
      if (ok && !accepted) accepted = name;

      results.push({
        environment: name,
        status: response.status,
        accepted: ok,
        merchantFound,
        apiKeyValid: ok,
        message,
      });
    } catch (error) {
      results.push({
        environment: name,
        status: 0,
        accepted: false,
        merchantFound: false,
        apiKeyValid: false,
        message: error.message,
      });
    }
  }

  return { accepted, results };
}

/**
 * Turn a credential diagnosis into one clear sentence plus a fix.
 * Kept next to diagnoseCredentials so the wording stays in sync with it.
 */
export function describeCredentialProblem({ accepted, results }, currentMode) {
  if (accepted) {
    return {
      problem: `These credentials belong to the ${accepted} environment, but DUITKU_MODE is set to ${currentMode}.`,
      fix: `Set DUITKU_MODE=${accepted} (and point APP_BASE_URL at that site).`,
    };
  }

  const merchantFoundSomewhere = results.filter((r) => r.merchantFound);
  if (merchantFoundSomewhere.length) {
    const where = merchantFoundSomewhere.map((r) => r.environment).join(' and ');
    return {
      problem: `The merchant code exists in ${where}, but the API key does not match it there.`,
      fix: 'Copy the API key from the SAME project as this merchant code: Duitku dashboard -> My Project -> Edit project -> view API key (password required). Sandbox and production projects each have their own key.',
    };
  }

  return {
    problem: 'The merchant code was not found in either environment.',
    fix: 'Copy both the merchant code and the API key from one Duitku project (dashboard -> My Project).',
  };
}
