import test from 'node:test';
import assert from 'node:assert/strict';

// The app module reads DATABASE_URL at import time. Point it at an unroutable
// host: the tests below only exercise middleware and validation, which never
// reach the database. Requests that would hit pg fail fast with 503, which is
// still the correct assertion target for "no route matched".
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.CORS_ORIGIN = '';
process.env.NODE_ENV = 'test';

const { default: app } = await import('../app.js');

let server;
let baseUrl;

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const get = (path, init = {}) => fetch(`${baseUrl}${path}`, init);

test('security headers are present on every response', async () => {
  const res = await get('/api/does-not-exist');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok(res.headers.get('permissions-policy')?.includes('camera=()'));
});

test('CORS denies a foreign origin when CORS_ORIGIN is empty', async () => {
  const res = await get('/api/content', { headers: { Origin: 'https://evil.test' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('CORS preflight from a foreign origin is not granted', async () => {
  const res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://evil.test',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('unknown API routes return a JSON 404, not HTML', async () => {
  const res = await get('/api/nope');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type') || '', /application\/json/);
  assert.deepEqual(await res.json(), { error: 'Not found' });
});

test('/api/health answers JSON even when the database is down', async () => {
  const res = await get('/api/health');
  assert.ok([200, 503].includes(res.status));
  const body = await res.json();
  assert.equal(body.service, 'canyoning-bali-api');
  assert.ok(body.database);
});

test('availability range rejects a span longer than 366 days', async () => {
  const res = await get('/api/availability/range?tourId=aling&from=2000-01-01&to=2030-01-01');
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /366 days/);
});

test('availability range rejects a reversed range', async () => {
  const res = await get('/api/availability/range?tourId=aling&from=2026-12-31&to=2026-12-01');
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /on or before/);
});

test('availability range rejects a malformed date', async () => {
  const res = await get('/api/availability/range?tourId=aling&from=20-12-2026&to=2026-12-31');
  assert.equal(res.status, 400);
});

test('availability range rejects a missing tourId', async () => {
  const res = await get('/api/availability/range?from=2026-12-01&to=2026-12-31');
  assert.equal(res.status, 400);
});

test('booking creation rejects an invalid body before touching the database', async () => {
  const res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tourId: '', date: '2026-02-30', people: 0, name: '' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Validation failed');
  const fields = body.details.map((d) => d.field).sort();
  assert.ok(fields.includes('tourId'));
  assert.ok(fields.includes('date'));
  assert.ok(fields.includes('people'));
  assert.ok(fields.includes('name'));
});

test('availability range rejects an invalid calendar day, not a 500', async () => {
  // Regression: 2026-02-30 passed the old shape check, reached Postgres and the
  // driver answered "date/time field value out of range", leaking as a 500.
  const res = await get('/api/availability/range?tourId=aling&from=2026-02-30&to=2026-03-05');
  assert.equal(res.status, 400);
});

test('availability rejects an impossible day instead of returning 500', async () => {
  for (const date of ['2026-02-30', '2026-13-01', '2026-04-31']) {
    const res = await get(`/api/availability?tourId=aling&date=${date}`);
    assert.equal(res.status, 400, date);
  }
});

test('contact rejects an impossible preferred date instead of returning 500', async () => {
  const res = await fetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'T', whatsapp: '12345678', preferredDate: '2026-02-30' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Validation failed');
  assert.ok(body.details.some((d) => d.field === 'preferredDate'));
});

test('booking creation rejects an impossible date before touching the database', async () => {
  const res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tourId: 'aling', date: '2026-02-30', people: 2, name: 'T', whatsapp: '12345678' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(body.details.some((d) => d.field === 'date'));
});

test('admin routes are closed without a token', async () => {
  const res = await get('/api/admin/bookings');
  assert.ok([401, 403].includes(res.status), `expected 401/403, got ${res.status}`);
});
