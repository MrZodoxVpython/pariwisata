/**
 * Manual Bitcoin payments.
 *
 * Duitku does not offer a Bitcoin channel, so Bitcoin is settled outside the
 * gateway: the server issues an invoice (address + exact BTC amount) and an
 * admin confirms it once the transaction is visible on-chain.
 *
 * The IDR price of one BTC is fetched from CoinGecko and cached for a few
 * minutes. `BITCOIN_IDR_RATE` is used as a fallback when the API is unreachable
 * so a short outage cannot take checkout down.
 */

const RATE_TTL_MS = 5 * 60 * 1000;
const RATE_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=idr';

/** Public method name used everywhere the payment row stores `payment_method`. */
export const BITCOIN_METHOD = 'bitcoin';

let cachedRate = { rate: 0, at: 0, source: null };

function env(name, fallback = '') {
  const value = process.env[name];
  return value == null || value === '' ? fallback : String(value).trim();
}

export function bitcoinConfig() {
  const fallbackRate = Number(env('BITCOIN_IDR_RATE', '0')) || 0;
  const expiryMinutes = Number(env('BITCOIN_EXPIRY_MINUTES', '60')) || 60;
  const address = env('BITCOIN_ADDRESS');
  return {
    address,
    fallbackRate,
    expiryMinutes,
    configured: Boolean(address),
  };
}

export function isBitcoinConfigured() {
  return bitcoinConfig().configured;
}

/** Non-secret summary for the health endpoint. */
export function bitcoinConfigSummary() {
  const config = bitcoinConfig();
  return {
    configured: config.configured,
    addressSet: Boolean(config.address),
    fallbackRateSet: config.fallbackRate > 0,
    expiryMinutes: config.expiryMinutes,
  };
}

/**
 * Returns { rate, source } where rate is IDR per whole BTC.
 * Cache first, then CoinGecko, then BITCOIN_IDR_RATE, then a stale cache.
 */
export async function getBitcoinIdrRate() {
  const now = Date.now();
  if (cachedRate.rate > 0 && now - cachedRate.at < RATE_TTL_MS) {
    return { rate: cachedRate.rate, source: cachedRate.source };
  }

  const config = bitcoinConfig();

  try {
    const response = await fetch(RATE_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const data = await response.json();
      const rate = Number(data?.bitcoin?.idr) || 0;
      if (rate > 0) {
        cachedRate = { rate, at: now, source: 'coingecko' };
        return { rate, source: 'coingecko' };
      }
    }
  } catch (error) {
    console.error('Bitcoin rate lookup failed:', error.message);
  }

  if (config.fallbackRate > 0) {
    cachedRate = { rate: config.fallbackRate, at: now, source: 'env' };
    return { rate: config.fallbackRate, source: 'env' };
  }

  if (cachedRate.rate > 0) {
    return { rate: cachedRate.rate, source: cachedRate.source };
  }

  return { rate: 0, source: null };
}

/** IDR amount -> BTC amount, rounded to satoshi precision. */
export function btcAmountFor(idr, rate) {
  const value = Number(idr);
  if (!Number.isFinite(value) || value <= 0 || !rate) return 0;
  return Math.round((value / rate) * 1e8) / 1e8;
}

/** BIP21 URI that wallet apps understand. */
export function buildBitcoinUri({ address, amount, label, message }) {
  const params = new URLSearchParams();
  if (amount) params.set('amount', String(amount));
  if (label) params.set('label', label);
  if (message) params.set('message', message);
  const query = params.toString();
  return `bitcoin:${address}${query ? `?${query}` : ''}`;
}
