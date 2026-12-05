import assert from 'node:assert/strict';
import { computeRating } from '../../client/src/lib/rating.js';

// Live Google data wins.
assert.deepEqual(computeRating({ rating: 4.8, count: 210, mapsUri: 'g', reviews: [{ id: 'a' }] }, []), {
  rating: 4.8, count: 210, mapsUri: 'g', source: 'Google', live: true, liveReviews: true,
});

// Google returns a rating but withholds the review text: rating stays live,
// the review cards must fall back to the curated ones.
assert.deepEqual(computeRating({ rating: 5, count: 345, mapsUri: 'g', reviews: [] }, []), {
  rating: 5, count: 345, mapsUri: 'g', source: 'Google', live: true, liveReviews: false,
});

// No Google data → average the curated reviews.
const curated = [{ rating: 5 }, { rating: 4 }, { rating: 5 }];
assert.deepEqual(computeRating(null, curated), {
  rating: 4.7, count: 3, mapsUri: null, source: 'Guest reviews', live: false, liveReviews: false,
});

// Zero-count Google payload must not win over curated reviews.
assert.equal(computeRating({ rating: 0, count: 0 }, curated).live, false);

// Nothing at all → neutral 5.0 with zero count.
assert.deepEqual(computeRating(null, []), {
  rating: 5, count: 0, mapsUri: null, source: 'Guest reviews', live: false, liveReviews: false,
});

console.log('rating self-check passed');
