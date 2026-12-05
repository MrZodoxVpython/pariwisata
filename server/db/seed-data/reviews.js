/**
 * Curated guest reviews.
 *
 * Intentionally empty. Earlier versions shipped six invented testimonials that
 * were labelled "Google" and "TripAdvisor" — they were never real and presenting
 * them as platform reviews is both a terms-of-service violation and misleading
 * advertising. Real reviews must be entered by the owner through
 * Admin → Reviews, with a source URL that can be verified.
 *
 * Shape of a valid entry:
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
export const REVIEWS = [];
