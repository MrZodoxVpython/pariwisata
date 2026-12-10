import test from 'node:test';
import assert from 'node:assert/strict';

// These tests never reach the database: paymentMethodAvailability() reads
// site_settings, and the lookup is written to fail soft (defaults = enabled).
// Pointing DATABASE_URL at an unroutable host makes that path explicit.
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';

const { isChannelInactiveError } = await import('../lib/doku.js');
const { paymentMethodAvailability } = await import('../lib/paymentMethods.js');

test('isChannelInactiveError matches the DOKU 400 channel refusal', () => {
  const error = new Error('DOKU HTTP 400: PAYMENT CHANNEL IS INACTIVE');
  error.doku = { message: 'PAYMENT CHANNEL IS INACTIVE' };
  assert.equal(isChannelInactiveError(error), true);
});

test('isChannelInactiveError matches error_messages arrays', () => {
  const error = new Error('DOKU HTTP 400');
  error.doku = { error_messages: ['PAYMENT CHANNEL IS INACTIVE'] };
  assert.equal(isChannelInactiveError(error), true);
});

test('isChannelInactiveError ignores unrelated gateway failures', () => {
  assert.equal(isChannelInactiveError(new Error('DOKU HTTP 502: Bad Gateway')), false);
  assert.equal(isChannelInactiveError(new Error('invalid_client_id')), false);
  assert.equal(isChannelInactiveError(null), false);
});

test('every DOKU method is disabled when the gateway is not configured', async () => {
  delete process.env.DOKU_CLIENT_ID;
  delete process.env.DOKU_SECRET_KEY;
  const { methods, gatewayConfigured } = await paymentMethodAvailability();
  assert.equal(gatewayConfigured, false);
  for (const method of ['qris', 'atm_bersama', 'card']) {
    assert.equal(methods[method].enabled, false);
    assert.equal(methods[method].reason, 'gateway_not_configured');
  }
});

test('Bitcoin is disabled while NOWPayments is not configured', async () => {
  delete process.env.NOWPAYMENTS_API_KEY;
  const { methods } = await paymentMethodAvailability();
  assert.equal(methods.bitcoin.enabled, false);
  assert.equal(methods.bitcoin.reason, 'gateway_not_configured');
});

test('a configured NOWPayments key enables Bitcoin', async () => {
  process.env.NOWPAYMENTS_API_KEY = 'test-key';
  try {
    const { methods } = await paymentMethodAvailability();
    assert.equal(methods.bitcoin.enabled, true);
    assert.equal(methods.bitcoin.reason, null);
  } finally {
    delete process.env.NOWPAYMENTS_API_KEY;
  }
});

test('a configured gateway leaves DOKU methods enabled by default', async () => {
  process.env.DOKU_CLIENT_ID = 'MCH-0001-12345678901234';
  process.env.DOKU_SECRET_KEY = 'test-secret';
  try {
    const { methods, gatewayConfigured } = await paymentMethodAvailability();
    assert.equal(gatewayConfigured, true);
    for (const method of ['qris', 'atm_bersama', 'card']) {
      assert.equal(methods[method].enabled, true);
      assert.equal(methods[method].reason, null);
    }
  } finally {
    delete process.env.DOKU_CLIENT_ID;
    delete process.env.DOKU_SECRET_KEY;
  }
});

// A refused channel must stop being offered, and must come back on its own once
// the cool-down expires (that is how a freshly activated DOKU channel returns
// without a deploy). The health lookup fails soft without a database, so these
// exercise the decision function directly.
test('a recently refused channel is hidden with reason channel_inactive', async () => {
  const { channelStateReason } = await import('../lib/paymentMethods.js');
  const justNow = new Date().toISOString();
  assert.equal(
    channelStateReason({ state: 'inactive', checked_at: justNow }),
    'channel_inactive'
  );
});

test('a refusal older than the cool-down is retried', async () => {
  const { channelStateReason } = await import('../lib/paymentMethods.js');
  const longAgo = new Date(Date.now() - 11 * 60 * 1000).toISOString();
  assert.equal(channelStateReason({ state: 'inactive', checked_at: longAgo }), null);
});

test('a healthy or unknown channel is never hidden', async () => {
  const { channelStateReason } = await import('../lib/paymentMethods.js');
  assert.equal(channelStateReason(null), null);
  assert.equal(channelStateReason({ state: 'unknown', checked_at: new Date().toISOString() }), null);
  assert.equal(channelStateReason({ state: 'inactive', checked_at: null }), null);
});
