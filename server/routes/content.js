import { Router } from 'express';
import { query } from '../lib/db.js';
import { asyncHandler, httpError, isCalendarDate } from '../lib/http.js';
import { loadContent } from '../lib/content.js';
import { getAvailability, getAvailabilityRange } from '../lib/availability.js';
import {
  serializeTour,
  serializePickup,
  serializeReview,
  serializeGuide,
  serializeGalleryImage,
  serializeArticle,
  serializePolicy,
} from '../lib/serializers.js';

const router = Router();

router.get(
  '/content',
  asyncHandler(async (req, res) => {
    const data = await loadContent();
    // The payload is built from a handful of small tables plus a cached Google
    // lookup, so it is safe to let the CDN and the browser reuse it briefly.
    // `stale-while-revalidate` keeps the page fast while a fresh copy is built.
    res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    res.json({ success: true, data });
  })
);

router.get(
  '/tours',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.tours where active = true order by sort_order, name'
    );
    res.json({ success: true, tours: rows.map(serializeTour) });
  })
);

router.get(
  '/tours/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.tours where id = $1 and active = true',
      [req.params.id]
    );
    if (!rows[0]) throw httpError(404, 'Tour not found');
    res.json({ success: true, tour: serializeTour(rows[0]) });
  })
);

router.get(
  '/pickups',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.pickups where active = true order by sort_order, label'
    );
    res.json({ success: true, pickups: rows.map(serializePickup) });
  })
);

router.get(
  '/reviews',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.reviews where published = true order by sort_order, id'
    );
    res.json({ success: true, reviews: rows.map(serializeReview) });
  })
);

router.get(
  '/guides',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.guides order by sort_order, id');
    res.json({ success: true, guides: rows.map(serializeGuide) });
  })
);

router.get(
  '/gallery',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.gallery order by sort_order, id');
    res.json({ success: true, gallery: rows.map(serializeGalleryImage) });
  })
);

router.get(
  '/articles',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.articles where published = true order by sort_order, title'
    );
    res.json({ success: true, articles: rows.map(serializeArticle) });
  })
);

router.get(
  '/articles/:slug',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.articles where slug = $1 and published = true',
      [req.params.slug]
    );
    if (!rows[0]) throw httpError(404, 'Article not found');
    res.json({ success: true, article: serializeArticle(rows[0]) });
  })
);

router.get(
  '/availability',
  asyncHandler(async (req, res) => {
    const tourId = typeof req.query.tourId === 'string' ? req.query.tourId.trim().slice(0, 80) : '';
    const date = typeof req.query.date === 'string' ? req.query.date.trim().slice(0, 10) : '';
    if (!tourId || !isCalendarDate(date)) {
      throw httpError(400, 'tourId and date (YYYY-MM-DD) are required');
    }
    const availability = await getAvailability(tourId, date);
    if (!availability) throw httpError(404, 'Tour not found');
    res.json({ success: true, availability });
  })
);

// Availability for a range of dates of one tour. Used by the booking dialog
// calendar to mark full / closed days before a guest picks one.
router.get(
  '/availability/range',
  asyncHandler(async (req, res) => {
    const tourId = typeof req.query.tourId === 'string' ? req.query.tourId.trim().slice(0, 80) : '';
    const from = typeof req.query.from === 'string' ? req.query.from.trim().slice(0, 10) : '';
    const to = typeof req.query.to === 'string' ? req.query.to.trim().slice(0, 10) : '';
    if (!tourId || !isCalendarDate(from) || !isCalendarDate(to)) {
      throw httpError(400, 'tourId, from and to (YYYY-MM-DD) are required');
    }
    if (from > to) throw httpError(400, 'from must be on or before to');
    // The booking calendar only ever needs a few months. Without a ceiling a
    // single request could ask for 47,000 days and return a 5 MB payload.
    const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
    if (spanDays > 366) throw httpError(400, 'The date range cannot span more than 366 days');
    const map = await getAvailabilityRange(tourId, from, to);
    if (!map) throw httpError(404, 'Tour not found');
    res.json({ success: true, availability: Array.from(map.values()) });
  })
);

router.get(
  '/policies/:slug',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.policies where slug = $1', [
      req.params.slug,
    ]);
    if (!rows[0]) throw httpError(404, 'Policy not found');
    res.json({ success: true, policy: serializePolicy(rows[0]) });
  })
);

export default router;