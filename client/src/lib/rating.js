/**
 * Pure rating resolution: live Google data wins, curated reviews are the fallback.
 * Kept free of React imports so it can be unit-checked in plain Node.
 */
export function computeRating(google, reviews = []) {
  // Google sometimes returns a rating but withholds the review text entirely.
  // The rating is still live; the review cards must fall back to curated ones.
  const liveReviews = Boolean(google?.reviews?.length);

  if (google && google.count > 0 && google.rating) {
    return {
      rating: google.rating,
      count: google.count,
      mapsUri: google.mapsUri || null,
      source: 'Google',
      live: true,
      liveReviews,
    };
  }

  const count = reviews.length;
  const rating = count
    ? Math.round((reviews.reduce((sum, r) => sum + (r.rating || 5), 0) / count) * 10) / 10
    : 5;

  return { rating, count, mapsUri: null, source: 'Guest reviews', live: false, liveReviews: false };
}

export function formatRating(value) {
  return Number(value).toFixed(1);
}
