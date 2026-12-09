import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBookingBody } from '../routes/bookings.js';

const valid = {
  tourId: 'aling',
  date: '2026-12-20',
  people: 2,
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  whatsapp: '+62 812 3456 7890',
};

test('accepts a minimal valid booking', () => {
  const { value, errors } = validateBookingBody(valid);
  assert.deepEqual(errors, []);
  assert.equal(value.tourId, 'aling');
  assert.equal(value.people, 2);
});

test('accepts snake_case aliases used by older clients', () => {
  const { value, errors } = validateBookingBody({
    ...valid,
    tour_id: 'aling',
    pickup_id: 'kuta',
  });
  assert.deepEqual(errors, []);
  assert.equal(value.tourId, 'aling');
  assert.equal(value.pickupId, 'kuta');
});

test('requires a tour', () => {
  const { errors } = validateBookingBody({ ...valid, tourId: '' });
  assert.ok(errors.some((e) => e.field === 'tourId'));
});

test('rejects a malformed date', () => {
  for (const date of ['', '20-12-2026', '2026-13-01', 'tomorrow']) {
    const { errors } = validateBookingBody({ ...valid, date });
    assert.ok(errors.some((e) => e.field === 'date'), `date ${date} should be rejected`);
  }
});

test('rejects impossible calendar dates', () => {
  // Date.parse would roll 2026-02-30 over to March; the shape check alone is
  // not enough, which is why the validator parses too.
  const { errors } = validateBookingBody({ ...valid, date: '2026-02-30' });
  assert.ok(errors.some((e) => e.field === 'date'));
});

test('guests must be a whole number between 1 and 50', () => {
  for (const people of [0, -1, 51, 2.5, 'two', null]) {
    const { errors } = validateBookingBody({ ...valid, people });
    assert.ok(errors.some((e) => e.field === 'people'), `people ${people} should be rejected`);
  }
  assert.deepEqual(validateBookingBody({ ...valid, people: 50 }).errors, []);
  assert.deepEqual(validateBookingBody({ ...valid, people: 1 }).errors, []);
});

test('email is optional but must be valid when present', () => {
  assert.deepEqual(validateBookingBody({ ...valid, email: '' }).errors, []);
  assert.deepEqual(validateBookingBody({ ...valid, email: undefined }).errors, []);
  for (const email of ['nope', 'a@b', 'a b@c.com']) {
    const { errors } = validateBookingBody({ ...valid, email });
    assert.ok(errors.some((e) => e.field === 'email'), `email ${email} should be rejected`);
  }
});

test('whatsapp is required and needs at least 7 digits', () => {
  assert.ok(validateBookingBody({ ...valid, whatsapp: '' }).errors.some((e) => e.field === 'whatsapp'));
  assert.ok(validateBookingBody({ ...valid, whatsapp: '123456' }).errors.some((e) => e.field === 'whatsapp'));
  assert.deepEqual(validateBookingBody({ ...valid, whatsapp: '1234567' }).errors, []);
  // Formatting characters do not count towards the digit minimum.
  assert.deepEqual(validateBookingBody({ ...valid, whatsapp: '+62 812-3456-78' }).errors, []);
});

test('trims and caps long text fields', () => {
  const { value } = validateBookingBody({
    ...valid,
    name: `  ${'a'.repeat(500)}  `,
    message: 'x'.repeat(5000),
  });
  assert.equal(value.name.length, 120);
  assert.equal(value.message.length, 2000);
});

test('reports every invalid field at once', () => {
  const { errors } = validateBookingBody({});
  const fields = errors.map((e) => e.field).sort();
  assert.deepEqual(fields, ['date', 'name', 'people', 'tourId', 'whatsapp']);
});
