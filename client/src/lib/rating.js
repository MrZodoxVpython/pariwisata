/**
 * Pure rating resolution: live Google data wins, curated reviews are the fallback.
 * Kept free of React imports so it can be unit-checked in plain Node.
 */
export function computeRating(google, reviews = []) {
  if (google && google.count > 0 && google.rating) {
    return {
      rating: google.rating,
      count: google.count,
      mapsUri: google.mapsUri || null,
      source: 'Google',
      live: true,
    };
  }

  const count = reviews.length;
  const rating = count
    ? Math.round((reviews.reduce((sum, r) => sum + (r.rating || 5), 0) / count) * 10) / 10
    : 5;

  return { rating, count, mapsUri: null, source: 'Guest reviews', live: false };
}

export function formatRating(value) {
  return Number(value).toFixed(1);
}
