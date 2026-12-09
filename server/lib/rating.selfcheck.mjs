import assert from 'node:assert/strict';
import { computeRating } from '../../client/src/lib/rating.js';

// Live Google data wins.
assert.deepEqual(computeRating({ rating: 4.8, count: 210, mapsUri: 'g', reviews: [{ id: 'a' }] }, []), {
  rating: 4.8, count: 210, mapsUri: 'g', tripadvisorUrl: null, source: 'Google',
  live: true, liveReviews: true, googleLive: true, tripadvisorLive: false,
});

// Google returns a rating but withholds the review text: rating stays live,
// the review cards must fall back to the curated ones.
assert.deepEqual(computeRating({ rating: 5, count: 345, mapsUri: 'g', reviews: [] }, []), {
  rating: 5, count: 345, mapsUri: 'g', tripadvisorUrl: null, source: 'Google',
  live: true, liveReviews: false, googleLive: true, tripadvisorLive: false,
});

// No provider data → average the curated reviews.
const curated = [{ rating: 5 }, { rating: 4 }, { rating: 5 }];
assert.deepEqual(computeRating(null, curated), {
  rating: 4.7, count: 3, mapsUri: null, tripadvisorUrl: null, source: 'Guest reviews',
  live: false, liveReviews: false, googleLive: false, tripadvisorLive: false,
});

// Zero-count Google payload must not win over curated reviews.
assert.equal(computeRating({ rating: 0, count: 0 }, curated).live, false);

// Nothing at all → neutral 5.0 with zero count.
assert.deepEqual(computeRating(null, []), {
  rating: 5, count: 0, mapsUri: null, tripadvisorUrl: null, source: 'Guest reviews',
  live: false, liveReviews: false, googleLive: false, tripadvisorLive: false,
});

// Both providers present: counts are summed and the average is weighted by
// count, not a plain mean of the two ratings.
const both = computeRating(
  { rating: 4.8, count: 300, mapsUri: 'g', reviews: [{ id: 'a' }] },
  [],
  { rating: 4.0, count: 100, url: 't', reviews: [] }
);
assert.equal(both.count, 400);
assert.equal(both.rating, 4.6); // (4.8*300 + 4.0*100) / 400 = 4.6
assert.equal(both.source, 'Google + Tripadvisor');
assert.equal(both.googleLive, true);
assert.equal(both.tripadvisorLive, true);
assert.equal(both.liveReviews, true);
assert.equal(both.tripadvisorUrl, 't');

// Tripadvisor alone is still live and uses its own URL.
const taOnly = computeRating(null, [], { rating: 4.5, count: 50, url: 'u', reviews: [] });
assert.equal(taOnly.live, true);
assert.equal(taOnly.source, 'Tripadvisor');
assert.equal(taOnly.googleLive, false);
assert.equal(taOnly.mapsUri, null);
assert.equal(taOnly.tripadvisorUrl, 'u');

// A provider with a count but a 0 rating is not "live" (combine filters it).
assert.equal(computeRating({ rating: 0, count: 12 }, []).live, false);

console.log('rating self-check passed');
