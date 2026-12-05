/**
 * Pure rating resolution: live Google and Tripadvisor data win, curated reviews
 * are the fallback. Kept free of React imports so it can be unit-checked in
 * plain Node.
 */

/** Combines provider counts into one weighted average. */
function combine(providers) {
  const live = providers.filter((p) => p && p.count > 0 && p.rating);
  if (!live.length) return null;

  const total = live.reduce((sum, p) => sum + p.count, 0);
  const weighted = live.reduce((sum, p) => sum + p.rating * p.count, 0);
  return {
    rating: Math.round((weighted / total) * 10) / 10,
    count: total,
  };
}

export function computeRating(google, reviews = [], tripadvisor = null) {
  // A provider can return a rating while withholding the review text entirely.
  // The rating is still live; the review cards must fall back to curated ones.
  const googleReviews = Boolean(google?.reviews?.length);
  const tripadvisorReviews = Boolean(tripadvisor?.reviews?.length);
  const liveReviews = googleReviews || tripadvisorReviews;

  const combined = combine([google, tripadvisor]);
  if (combined) {
    return {
      rating: combined.rating,
      count: combined.count,
      mapsUri: google?.mapsUri || null,
      tripadvisorUrl: tripadvisor?.url || null,
      source: [google?.count ? 'Google' : null, tripadvisor?.count ? 'Tripadvisor' : null]
        .filter(Boolean)
        .join(' + '),
      live: true,
      liveReviews,
      googleLive: Boolean(google?.count),
      tripadvisorLive: Boolean(tripadvisor?.count),
    };
  }

  const count = reviews.length;
  const rating = count
    ? Math.round((reviews.reduce((sum, r) => sum + (r.rating || 5), 0) / count) * 10) / 10
    : 5;

  return {
    rating,
    count,
    mapsUri: null,
    tripadvisorUrl: null,
    source: 'Guest reviews',
    live: false,
    liveReviews: false,
    googleLive: false,
    tripadvisorLive: false,
  };
}

export function formatRating(value) {
  return Number(value).toFixed(1);
}
