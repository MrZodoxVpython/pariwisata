import test from 'node:test';
import assert from 'node:assert/strict';
import { planAmount } from '../routes/payments.js';

test('deposit is 25% of the total, rounded to the nearest 1,000', () => {
  assert.equal(planAmount({ total: 4_000_000 }, 'deposit'), 1_000_000);
  assert.equal(planAmount({ total: 3_500_000 }, 'deposit'), 875_000);
  // 1,750,000 * 0.25 = 437,500 → 438,000 (round half up to the nearest 1000)
  assert.equal(planAmount({ total: 1_750_000 }, 'deposit'), 438_000);
  assert.equal(planAmount({ total: 999_999 }, 'deposit'), 250_000);
});

test('full always equals the booking total, unrounded', () => {
  assert.equal(planAmount({ total: 1_750_000 }, 'full'), 1_750_000);
  assert.equal(planAmount({ total: 1_234_567 }, 'full'), 1_234_567);
});

test('an unknown plan is treated as full payment, never as zero', () => {
  assert.equal(planAmount({ total: 2_000_000 }, 'weird'), 2_000_000);
  assert.equal(planAmount({ total: 2_000_000 }, undefined), 2_000_000);
});

test('string totals from pg are coerced to numbers', () => {
  assert.equal(planAmount({ total: '4000000' }, 'full'), 4_000_000);
  assert.equal(planAmount({ total: '4000000' }, 'deposit'), 1_000_000);
});

test('deposit is never negative or NaN for empty input', () => {
  assert.equal(planAmount({}, 'deposit'), 0);
  assert.equal(planAmount({ total: null }, 'deposit'), 0);
});
