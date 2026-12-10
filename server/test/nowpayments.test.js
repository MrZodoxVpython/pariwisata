import test from 'node:test';
import assert from 'node:assert/strict';

// These tests never reach the network: the module reads env on every call, so
// a test can set or clear a variable right before the assertion.
const {
  ipnSignature,
  verifyIpnSignature,
  mapStatus,
  nowpaymentsConfig,
  nowpaymentsConfigSummary,
  isNowPaymentsConfigured,
  createInvoice,
} = await import('../lib/nowpayments.js');

const SECRET = 'test-ipn-secret';

// A realistic IPN body. Keys are deliberately out of alphabetical order so the
// tests catch a signature implementation that forgot to sort them.
const IPN_BODY = JSON.stringify({
  order_id: 'CB-TEST-1',
  payment_status: 'finished',
  price_amount: 250000,
  price_currency: 'idr',
  pay_amount: 0.00012345,
  pay_currency: 'btc',
  nested: { z: 1, a: 2 },
});

const IPN_SIG = 'cee5190c4f070203a8426df78d6c5aa2361dd57e8a98d5877a340aa5482e531d6a36ebf96ff15e023767c02063146404e3cfe503f0f23729e478c3fd1a7fde48';

test('mapStatus only confirms on "finished"', () => {
  assert.equal(mapStatus('finished'), 'paid');
  assert.equal(mapStatus('FINISHED'), 'paid');
});

test('mapStatus keeps every in-flight status pending', () => {
  for (const status of ['waiting', 'confirming', 'confirmed', 'sending', 'partially_paid']) {
    assert.equal(mapStatus(status), 'pending', `${status} must stay pending`);
  }
});

test('mapStatus maps terminal states and ignores refunds', () => {
  assert.equal(mapStatus('failed'), 'failed');
  assert.equal(mapStatus('expired'), 'expired');
  // A refund must never downgrade a row that is already paid.
  assert.equal(mapStatus('refunded'), null);
  assert.equal(mapStatus(''), null);
  assert.equal(mapStatus(undefined), null);
});

test('ipnSignature is HMAC-SHA512 hex over the key-sorted body', () => {
  assert.equal(ipnSignature(IPN_BODY, SECRET), IPN_SIG);
});

test('ipnSignature does not depend on JSON key order', () => {
  const reordered = JSON.stringify({
    nested: { a: 2, z: 1 },
    pay_currency: 'btc',
    pay_amount: 0.00012345,
    price_currency: 'idr',
    price_amount: 250000,
    payment_status: 'finished',
    order_id: 'CB-TEST-1',
  });
  assert.equal(ipnSignature(reordered, SECRET), IPN_SIG);
});

test('ipnSignature returns null without a secret or for a non-JSON body', () => {
  assert.equal(ipnSignature(IPN_BODY, ''), null);
  assert.equal(ipnSignature('not json', SECRET), null);
});

test('verifyIpnSignature accepts the real signature', () => {
  process.env.NOWPAYMENTS_IPN_SECRET = SECRET;
  assert.equal(verifyIpnSignature(IPN_BODY, IPN_SIG), true);
  assert.equal(verifyIpnSignature(IPN_BODY, IPN_SIG.toUpperCase()), true);
});

test('verifyIpnSignature rejects a wrong, missing, or tampered signature', () => {
  process.env.NOWPAYMENTS_IPN_SECRET = SECRET;
  assert.equal(verifyIpnSignature(IPN_BODY, 'deadbeef'), false);
  assert.equal(verifyIpnSignature(IPN_BODY, ''), false);
  assert.equal(verifyIpnSignature(IPN_BODY, null), false);

  // Same fields, different amount: the signature must no longer match.
  const tampered = IPN_BODY.replace('250000', '1000');
  assert.equal(verifyIpnSignature(tampered, IPN_SIG), false);
});

test('verifyIpnSignature refuses everything when the IPN secret is unset', () => {
  delete process.env.NOWPAYMENTS_IPN_SECRET;
  assert.equal(verifyIpnSignature(IPN_BODY, IPN_SIG), false);
});

test('Bitcoin stays disabled without an API key', () => {
  delete process.env.NOWPAYMENTS_API_KEY;
  assert.equal(isNowPaymentsConfigured(), false);
  assert.equal(nowpaymentsConfig().configured, false);
});

test('the config summary never exposes the secrets', () => {
  process.env.NOWPAYMENTS_API_KEY = 'super-secret-api-key';
  process.env.NOWPAYMENTS_IPN_SECRET = 'super-secret-ipn';
  try {
    const summary = nowpaymentsConfigSummary();
    assert.equal(summary.configured, true);
    assert.equal(summary.apiKeySet, true);
    assert.equal(summary.ipnSecretSet, true);
    assert.equal(summary.apiKeyFingerprint.length, 8);
    assert.ok(!JSON.stringify(summary).includes('super-secret'));
  } finally {
    delete process.env.NOWPAYMENTS_API_KEY;
    delete process.env.NOWPAYMENTS_IPN_SECRET;
  }
});

test('createInvoice rejects a non-positive amount before any request', async () => {
  process.env.NOWPAYMENTS_API_KEY = 'test-key';
  try {
    await assert.rejects(() => createInvoice({ amountIdr: 0, orderId: 'x' }), /Invalid invoice amount/);
    await assert.rejects(() => createInvoice({ amountIdr: 'abc', orderId: 'x' }), /Invalid invoice amount/);
  } finally {
    delete process.env.NOWPAYMENTS_API_KEY;
  }
});
