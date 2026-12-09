import test from 'node:test';
import assert from 'node:assert/strict';
import { digest, signature, verifyNotification, toDokuText } from '../lib/doku.js';

const SECRET = 'test-secret-key';
const CLIENT_ID = 'MCH-0001-12345678901234';
const REQUEST_ID = '479b663f-5c9d-400d-8e80-3e5c2f2a9d11';
const TIMESTAMP = '2020-08-11T08:45:42Z';
const TARGET = '/checkout/v1/payment';

const base = { clientId: CLIENT_ID, requestId: REQUEST_ID, timestamp: TIMESTAMP, target: TARGET, secretKey: SECRET };

test('digest is a stable base64 SHA-256 of the raw body', () => {
  const body = '{"order":{"amount":100000}}';
  const one = digest(body);
  assert.match(one, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(one, digest(body));
  assert.notEqual(one, digest(`${body} `));
});

test('signature is a stable HMACSHA256= value', () => {
  const digestValue = digest('{"order":{"amount":100000}}');
  const sig = signature({ ...base, digestValue });
  assert.match(sig, /^HMACSHA256=[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(sig, signature({ ...base, digestValue }));
});

test('any signature component changes the signature', () => {
  const digestValue = digest('{"order":{"amount":100000}}');
  const baseline = signature({ ...base, digestValue });
  const variants = [
    { clientId: `${CLIENT_ID}x` },
    { requestId: `${REQUEST_ID}x` },
    { timestamp: '2020-08-11T08:45:43Z' },
    { target: '/orders/v1/status/ORD-1' },
    { digestValue: digest('{"order":{"amount":100001}}') },
  ];
  for (const variant of variants) {
    assert.notEqual(signature({ ...base, digestValue, ...variant }), baseline);
  }
});

test('a different secret changes the signature', () => {
  const digestValue = digest('{}');
  assert.notEqual(
    signature({ ...base, digestValue }),
    signature({ ...base, digestValue, secretKey: 'other-secret' })
  );
});

test('GET signatures omit the Digest line', () => {
  const withDigest = signature({ ...base, digestValue: digest('') });
  const withoutDigest = signature({ ...base, digestValue: null });
  assert.notEqual(withDigest, withoutDigest);
});

test('verifyNotification accepts a correctly signed body and rejects tampering', () => {
  process.env.DOKU_CLIENT_ID = CLIENT_ID;
  process.env.DOKU_SECRET_KEY = SECRET;

  const rawBody = JSON.stringify({ order: { invoice_number: 'CB-1', amount: 100000 } });
  const digestValue = digest(rawBody);
  const headers = {
    'Client-Id': CLIENT_ID,
    'Request-Id': REQUEST_ID,
    'Request-Timestamp': TIMESTAMP,
    Signature: signature({ ...base, digestValue }),
  };

  assert.equal(verifyNotification({ headers, rawBody, path: TARGET }), true);
  assert.equal(verifyNotification({ headers, rawBody: `${rawBody} `, path: TARGET }), false);
  assert.equal(verifyNotification({ headers, rawBody, path: '/api/payments/callback' }), false);
  assert.equal(
    verifyNotification({ headers: { ...headers, Signature: 'HMACSHA256=deadbeef' }, rawBody, path: TARGET }),
    false
  );

  delete process.env.DOKU_CLIENT_ID;
  delete process.env.DOKU_SECRET_KEY;
});

// DOKU rejects any request field containing a character outside
// a-z A-Z 0-9 . - / + , = _ : ' @ % ( ) and space, answering
// "Invalid character, allowed only a-z A-Z 0-9 ...". Booking titles and guest
// names are free text, so they must be normalised before they are sent.
test('toDokuText strips characters DOKU rejects', () => {
  assert.equal(toDokuText('Canyoning Bali — Egar Canyon'), 'Canyoning Bali Egar Canyon');
  assert.equal(toDokuText('Guest “quoted” name'), 'Guest quoted name');
  assert.equal(toDokuText('André Müller'), 'Andr Mller');
  assert.equal(toDokuText('emoji 🧗 here'), 'emoji here');
  assert.equal(toDokuText('line\nbreak'), 'line break');
});

test('toDokuText keeps every character DOKU allows', () => {
  const allowed = "aZ09 .-/+,_:'@%()";
  assert.equal(toDokuText(allowed), allowed);
});

test('toDokuText collapses the space left behind and trims', () => {
  assert.equal(toDokuText('  a  —  b  '), 'a b');
  assert.equal(toDokuText(null), '');
  assert.equal(toDokuText(undefined), '');
});

test('toDokuText enforces the length limit', () => {
  assert.equal(toDokuText('x'.repeat(400)).length, 255);
  assert.equal(toDokuText('x'.repeat(400), 50).length, 50);
});
