import assert from 'node:assert/strict';
import { pickText, shapeReview } from '../lib/tripadvisorReviews.js';

// pickText must prefer the entry flagged primary, and survive empty input.
assert.equal(pickText([{ language: 'en', value: 'Hello', primary: true }]), 'Hello');
assert.equal(pickText([{ language: 'en', value: 'First' }, { language: 'id', value: 'Kedua' }]), 'First');
assert.equal(pickText([{ language: 'en', value: 'Fallback' }, { language: 'id', value: 'Utama', primary: true }]), 'Utama');
assert.equal(pickText([]), '');
assert.equal(pickText(null), '');
assert.equal(pickText(undefined), '');

// shapeReview must normalise a Terra review into the shape the site renders.
const shaped = shapeReview({
  id: 987,
  rating: 4,
  publish_ts: '2025-03-01T10:00:00Z',
  travel_date: '2025-02',
  url: 'https://www.tripadvisor.com/ShowUserReviews-x',
  title: [{ language: 'en', value: 'Great day', primary: true }],
  text: [{ language: 'en', value: 'Loved every minute.', primary: true }],
  user: { username: 'wayan_t', avatar_url: { url: 'https://example.com/a.jpg' } },
});

assert.deepEqual(shaped, {
  id: 'ta-987',
  author: 'wayan_t',
  authorPhoto: 'https://example.com/a.jpg',
  authorUri: null,
  rating: 4,
  title: 'Great day',
  text: 'Loved every minute.',
  relativeDate: '2025-02',
  publishedAt: '2025-03-01T10:00:00Z',
  url: 'https://www.tripadvisor.com/ShowUserReviews-x',
});

// Missing optional fields must not throw; the id prefix keeps Terra rows from
// colliding with Google review ids in the merged grid.
const bare = shapeReview({ id: 1, rating: 5 });
assert.equal(bare.id, 'ta-1');
assert.equal(bare.author, 'Tripadvisor member');
assert.equal(bare.authorPhoto, null);
assert.equal(bare.text, '');
assert.equal(bare.url, null);

console.log('tripadvisorReviews self-check passed');
