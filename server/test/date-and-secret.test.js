import test from 'node:test';
import assert from 'node:assert/strict';

import { isCalendarDate, safeEqual } from '../lib/http.js';

// Regression tests for the "impossible date reaches Postgres -> 500" bug.
// 2026-02-30 matches ^\d{4}-\d{2}-\d{2}$ and Date.parse() rolls it to 2026-03-02,
// so only a round-trip check rejects it.
test('isCalendarDate accepts real dates', () => {
  for (const value of ['2026-01-01', '2026-02-28', '2024-02-29', '2026-12-31']) {
    assert.equal(isCalendarDate(value), true, value);
  }
});

test('isCalendarDate rejects impossible calendar days', () => {
  for (const value of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-04-31', '2026-00-10']) {
    assert.equal(isCalendarDate(value), false, value);
  }
});

test('isCalendarDate rejects non-dates and non-strings', () => {
  for (const value of ['', '2026-1-1', '26-01-01', '2026/01/01', 'tomorrow', null, undefined, 20260101]) {
    assert.equal(isCalendarDate(value), false, String(value));
  }
});

test('safeEqual matches only identical strings', () => {
  assert.equal(safeEqual('secret-token', 'secret-token'), true);
  assert.equal(safeEqual('secret-token', 'secret-tokeN'), false);
});

test('safeEqual handles unequal and empty inputs without throwing', () => {
  // crypto.timingSafeEqual throws on length mismatch; the digest wrapper must not.
  assert.equal(safeEqual('short', 'a-much-longer-value'), false);
  assert.equal(safeEqual('', 'x'), false);
  assert.equal(safeEqual('x', ''), false);
  assert.equal(safeEqual(null, 'x'), false);
  assert.equal(safeEqual(undefined, undefined), true);
});
