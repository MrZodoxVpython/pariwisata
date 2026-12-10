import { query } from './db.js';
import { PAYMENT_METHODS, isDokuConfigured } from './doku.js';
import { BITCOIN_METHOD } from './bitcoin.js';
import { isNowPaymentsConfigured } from './nowpayments.js';

/**
 * Which payment methods the site may offer right now.
 *
 * Two independent reasons can hide a method:
 *
 *   1. the gateway is not configured in this deployment (DOKU keys,
 *      NOWPayments API key), and
 *   2. an admin switched the method off in Site settings, usually because the
 *      channel is inactive on the DOKU side and every attempt would fail with
 *      "PAYMENT CHANNEL IS INACTIVE".
 *
 * The guest-facing booking form asks this endpoint instead of hardcoding the
 * list, so a disabled channel is never offered in the first place.
 */

/** site_settings column that switches each DOKU method on or off. */
const SETTING_COLUMN = {
  [PAYMENT_METHODS.qris]: 'pay_qris_enabled',
  [PAYMENT_METHODS.atm_bersama]: 'pay_va_enabled',
  [PAYMENT_METHODS.card]: 'pay_card_enabled',
};

/** Defaults used when the column is missing (migration 021 not applied yet). */
const DEFAULT_ENABLED = true;

async function loadSettings() {
  try {
    const { rows } = await query('select * from public.site_settings where id = 1');
    return rows[0] || {};
  } catch (error) {
    // A settings lookup must never take checkout down: fall back to defaults.
    console.error('Could not read payment method settings:', error.message);
    return {};
  }
}

/**
 * Returns { methods, gateway } where `methods` maps each public method name to
 * { enabled, reason }. `reason` is null when enabled, otherwise one of
 * 'gateway_not_configured' or 'disabled_by_admin'.
 */
export async function paymentMethodAvailability() {
  const settings = await loadSettings();
  const dokuReady = isDokuConfigured();
  // Bitcoin now settles through NOWPayments, so the API key — not a static
  // wallet address — is what makes the method available.
  const bitcoinReady = isNowPaymentsConfigured();

  const methods = {};

  for (const method of Object.values(PAYMENT_METHODS)) {
    const column = SETTING_COLUMN[method];
    const raw = settings[column];
    const allowedByAdmin = raw === undefined || raw === null ? DEFAULT_ENABLED : Boolean(raw);

    let reason = null;
    if (!dokuReady) reason = 'gateway_not_configured';
    else if (!allowedByAdmin) reason = 'disabled_by_admin';

    methods[method] = { enabled: reason === null, reason };
  }

  methods[BITCOIN_METHOD] = {
    enabled: bitcoinReady,
    reason: bitcoinReady ? null : 'gateway_not_configured',
  };

  return {
    methods,
    gateway: 'doku',
    gatewayConfigured: dokuReady,
  };
}

/** Convenience list of method names a guest may pick right now. */
export async function enabledPaymentMethods() {
  const { methods } = await paymentMethodAvailability();
  return Object.entries(methods)
    .filter(([, value]) => value.enabled)
    .map(([name]) => name);
}
