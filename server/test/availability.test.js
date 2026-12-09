import test from 'node:test';
import assert from 'node:assert/strict';
import { getAvailability, getAvailabilityRange } from '../lib/availability.js';

/** Minimal stand-in for the pg query() helper. */
function fakeExecutor(table) {
  const calls = [];
  const executor = async (sql, params) => {
    calls.push({ sql, params });
    if (/from public\.tours where id/.test(sql)) {
      return { rows: table.tour ? [{ id: table.tour.id, daily_capacity: table.tour.daily_capacity }] : [] };
    }
    if (/from public\.tour_availability/.test(sql)) {
      return { rows: table.overrides || [] };
    }
    if (/from public\.booking_requests/.test(sql)) {
      if (table.bookingsRange) return { rows: table.bookingsRange };
      return { rows: [{ booked: table.booked ?? 0 }] };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  executor.calls = calls;
  return executor;
}

test('uses the tour default capacity when there is no override', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 }, booked: 3 });
  const result = await getAvailability('aling', '2026-12-20', exec);
  assert.deepEqual(result, {
    tourId: 'aling', date: '2026-12-20', capacity: 8, booked: 3,
    remaining: 5, isClosed: false, available: true,
  });
});

test('an override capacity wins over the tour default', async () => {
  const exec = fakeExecutor({
    tour: { id: 'aling', daily_capacity: 8 },
    overrides: [{ capacity: 4, is_closed: false }],
    booked: 1,
  });
  const result = await getAvailability('aling', '2026-12-20', exec);
  assert.equal(result.capacity, 4);
  assert.equal(result.remaining, 3);
});

test('a closed day reports zero remaining and is unavailable', async () => {
  const exec = fakeExecutor({
    tour: { id: 'aling', daily_capacity: 8 },
    overrides: [{ capacity: 8, is_closed: true }],
    booked: 0,
  });
  const result = await getAvailability('aling', '2026-12-20', exec);
  assert.equal(result.isClosed, true);
  assert.equal(result.remaining, 0);
  assert.equal(result.available, false);
});

test('remaining never goes negative when a day is overbooked', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 4 }, booked: 9 });
  const result = await getAvailability('aling', '2026-12-20', exec);
  assert.equal(result.remaining, 0);
  assert.equal(result.available, false);
});

test('an unknown tour returns null', async () => {
  const exec = fakeExecutor({ tour: null });
  assert.equal(await getAvailability('nope', '2026-12-20', exec), null);
});

test('locks the tour row only when asked', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 } });
  await getAvailability('aling', '2026-12-20', exec, { lock: true });
  assert.match(exec.calls[0].sql, /for update/);

  const unlocked = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 } });
  await getAvailability('aling', '2026-12-20', unlocked);
  assert.ok(!/for update/.test(unlocked.calls[0].sql));
});

test('range returns one entry per day, inclusive of both ends', async () => {
  const exec = fakeExecutor({
    tour: { id: 'aling', daily_capacity: 8 },
    overrides: [{ date: '2026-12-21', capacity: 2, is_closed: false }],
    bookingsRange: [
      { date: '2026-12-20', booked: 3 },
      { date: '2026-12-21', booked: 5 },
    ],
  });
  const map = await getAvailabilityRange('aling', '2026-12-20', '2026-12-22', exec);
  assert.deepEqual([...map.keys()], ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.equal(map.get('2026-12-20').booked, 3);
  // Override capacity of 2 with 5 booked: clamped to zero remaining.
  assert.equal(map.get('2026-12-21').capacity, 2);
  assert.equal(map.get('2026-12-21').remaining, 0);
  assert.equal(map.get('2026-12-22').booked, 0);
  assert.equal(map.get('2026-12-22').remaining, 8);
});

test('range returns null for an unknown tour', async () => {
  const exec = fakeExecutor({ tour: null });
  assert.equal(await getAvailabilityRange('nope', '2026-12-20', '2026-12-22', exec), null);
});

test('range handles a single-day span', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 } });
  const map = await getAvailabilityRange('aling', '2026-12-20', '2026-12-20', exec);
  assert.equal(map.size, 1);
});

test('range spans a month boundary correctly', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 } });
  const map = await getAvailabilityRange('aling', '2026-01-30', '2026-02-02', exec);
  assert.deepEqual([...map.keys()], ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
});

test('range spans a leap day', async () => {
  const exec = fakeExecutor({ tour: { id: 'aling', daily_capacity: 8 } });
  const map = await getAvailabilityRange('aling', '2028-02-28', '2028-03-01', exec);
  assert.deepEqual([...map.keys()], ['2028-02-28', '2028-02-29', '2028-03-01']);
});
