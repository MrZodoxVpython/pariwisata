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

/**
 * How long a refused channel stays hidden before we try it again.
 *
 * DOKU activation happens in the merchant dashboard, with no callback to us, so
 * the only way to notice it is to retry. Ten minutes keeps a guest from hitting
 * the dead channel again while letting an activation show up without a deploy.
 */
const CHANNEL_RETRY_MS = 10 * 60 * 1000;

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
 * Channel health as recorded by the checkout path, keyed by method name.
 *
 * A missing table (migration 023 not applied yet) must not take checkout down,
 * so any failure here degrades to "no knowledge" and the admin switch alone
 * decides.
 */
async function loadChannelHealth() {
  try {
    const { rows } = await query('select method, state, checked_at from public.payment_channel_health');
    const map = new Map();
    for (const row of rows) {
      map.set(row.method, row);
    }
    return map;
  } catch (error) {
    console.error('Could not read payment channel health:', error.message);
    return new Map();
  }
}

/** True when the channel was refused recently enough that retrying is pointless. */
function isRecentlyRefused(health) {
  if (!health || health.state !== 'inactive' || !health.checked_at) return false;
  const checkedAt = new Date(health.checked_at).getTime();
  if (!Number.isFinite(checkedAt)) return false;
  return Date.now() - checkedAt < CHANNEL_RETRY_MS;
}

/**
 * Why a channel-health row should hide its method, or null when it should not.
 * Exported so the cool-down rule can be tested without a database.
 */
export function channelStateReason(health) {
  return isRecentlyRefused(health) ? 'channel_inactive' : null;
}

/**
 * Record that DOKU refused a channel because it is not activated, so the method
 * stops being offered until the cool-down expires.
 */
export async function markChannelInactive(method, reason = null) {
  if (!method) return;
  try {
    await query(
      `insert into public.payment_channel_health (method, state, reason, checked_at, failures, updated_at)
       values ($1, 'inactive', $2, now(), 1, now())
       on conflict (method) do update
          set state = 'inactive',
              reason = excluded.reason,
              checked_at = now(),
              failures = public.payment_channel_health.failures + 1,
              updated_at = now()`,
      [method, reason]
    );
  } catch (error) {
    // Health tracking is an optimisation; never fail a checkout because of it.
    console.error('Could not record inactive payment channel:', error.message);
  }
}

/** Clear a previous refusal once the channel works again. */
export async function markChannelHealthy(method) {
  if (!method) return;
  try {
    await query(
      `update public.payment_channel_health
          set state = 'unknown', reason = null, checked_at = now(), updated_at = now()
        where method = $1 and state <> 'unknown'`,
      [method]
    );
  } catch (error) {
    console.error('Could not clear inactive payment channel:', error.message);
  }
}

/**
 * Returns { methods, gateway } where `methods` maps each public method name to
 * { enabled, reason }. `reason` is null when enabled, otherwise one of
 * 'gateway_not_configured', 'disabled_by_admin' or 'channel_inactive'.
 */
export async function paymentMethodAvailability() {
  const settings = await loadSettings();
  const health = await loadChannelHealth();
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
    // A channel DOKU refused is dead until the merchant activates it, so hide
    // it instead of letting guests pick it and land on an error page.
    else if (channelStateReason(health.get(method))) reason = 'channel_inactive';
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
