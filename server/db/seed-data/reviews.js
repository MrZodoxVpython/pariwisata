/**
 * Curated guest reviews.
 *
 * Earlier versions shipped six invented testimonials labelled "Google" and
 * "TripAdvisor". They were never real, and presenting them as platform reviews
 * is both a terms-of-service violation and misleading advertising. Those were
 * removed. Nothing here may be written or paraphrased by us: every entry must
 * be copy-pasted from a page that can be opened and checked.
 *
 * The single entry below is the only testimonial the client publishes on their
 * own site (canyoningbali.id, found on the home page and the tour page):
 *
 *     "WOW!! HIGHLY RECOMMEND!!" — RACHELLE VIA TRIP ADVISOR
 *
 * That page links to the Tripadvisor listing stored in
 * site_settings.tripadvisor_url, so the label is verifiable. The source page
 * shows no date and no country, therefore neither is guessed: the row says
 * "Undated" and uses a dash for the country. Do not "improve" these fields.
 *
 * Add new reviews through Admin → Reviews with a source URL. Shape of a valid
 * entry:
 *   {
 *     name: 'Jane D.',
 *     country: 'Australia',
 *     date: '2026-11-02',
 *     tour: 'Egar Canyon',
 *     rating: 5,
 *     source: 'Google',
 *     source_url: 'https://maps.app.goo.gl/…',   // required for Google/TripAdvisor
 *     initials: 'JD',
 *     color: '#0077B6',
 *     quote: 'The exact words from the review.',
 *   }
 */
export const REVIEWS = [
  {
    name: 'Rachelle',
    country: '—',
    date: 'Undated',
    tour: 'Canyoning Bali',
    rating: 5,
    source: 'Tripadvisor',
    source_url:
      'https://www.tripadvisor.com/Attraction_Review-g294226-d17382865-Reviews-Canyoning_Bali-Bali.html',
    initials: 'R',
    color: '#00AA6C',
    quote: 'WOW!! HIGHLY RECOMMEND!!',
  },
];
