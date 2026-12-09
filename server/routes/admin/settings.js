import { Router } from 'express';
import { query } from '../../lib/db.js';
import { asyncHandler, httpError } from '../../lib/http.js';
import { writeAudit } from '../../lib/audit.js';
import { asBool, asNullableText, asText } from './_helpers.js';
import { getGoogleReviews, resolvePlaceId, clearCache } from '../../lib/googleReviews.js';
import {
  getTripadvisorReviews,
  clearCache as clearTripadvisorCache,
} from '../../lib/tripadvisorReviews.js';

const router = Router();

/** Settings that change what the Google Places lookup returns. */
const GOOGLE_KEYS = ['google_api_key', 'google_mode', 'google_query', 'google_place_id'];

const FIELDS = {
  name: 160,
  url: 300,
  phone: 60,
  phone_href: 60,
  email: 200,
  address: 300,
  hours: 120,
  instagram: 300,
  facebook: 300,
  whatsapp: 300,
  tripadvisor_url: 500,
  tripadvisor_location_id: 60,
  google_place_id: 200,
  google_query: 200,
  currency: 10,
  announcement: 500,
  notify_email: 200,
  notify_whatsapp: 60,
  map_url: 500,
};

const MASK = '••••••••';

/** Never ship the stored API key to the browser; send a mask plus a flag. */
function present(row) {
  if (!row) return null;
  const { google_api_key: googleKey, tripadvisor_api_key: taKey, ...rest } = row;
  return {
    ...rest,
    google_api_key: googleKey ? MASK : '',
    google_api_key_set: Boolean(googleKey),
    tripadvisor_api_key: taKey ? MASK : '',
    tripadvisor_api_key_set: Boolean(taKey),
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.site_settings where id = 1');
    res.json({ success: true, settings: present(rows[0]) });
  })
);

router.put(
  '/',
  asyncHandler(async (req, res) => {
    const data = {};
    for (const [key, max] of Object.entries(FIELDS)) {
      if (req.body[key] !== undefined) data[key] = asNullableText(req.body[key], max);
    }
    if (req.body.announcement_active !== undefined) {
      data.announcement_active = asBool(req.body.announcement_active, false);
    }
    if (req.body.notify_customer_email !== undefined) {
      data.notify_customer_email = asBool(req.body.notify_customer_email, true);
    }
    if (req.body.notify_customer_whatsapp !== undefined) {
      data.notify_customer_whatsapp = asBool(req.body.notify_customer_whatsapp, true);
    }
    // Payment method switches (migration 021). A missing value keeps the column
    // untouched, so an older client cannot silently turn a channel back on.
    for (const key of ['pay_qris_enabled', 'pay_va_enabled', 'pay_card_enabled']) {
      if (req.body[key] !== undefined) data[key] = asBool(req.body[key], true);
    }
    if (req.body.google_mode !== undefined) {
      const mode = asText(req.body.google_mode, 10);
      data.google_mode = ['auto', 'manual', 'off'].includes(mode) ? mode : 'auto';
    }
    if (req.body.tripadvisor_mode !== undefined) {
      const mode = asText(req.body.tripadvisor_mode, 10);
      data.tripadvisor_mode = ['off', 'on', 'manual'].includes(mode) ? mode : 'off';
    }
    // An unchanged masked key means "keep what is stored"; an empty string clears it.
    for (const field of ['google_api_key', 'tripadvisor_api_key']) {
      if (req.body[field] === undefined) continue;
      const key = asText(req.body[field], 300);
      if (key === MASK) delete data[field];
      else data[field] = key || null;
    }

    if (data.name !== undefined && !data.name) throw httpError(400, 'Site name is required.');
    if (data.url !== undefined && !data.url) throw httpError(400, 'Site URL is required.');

    if (!Object.keys(data).length) {
      const current = await query('select * from public.site_settings where id = 1');
      return res.json({ success: true, settings: present(current.rows[0]) });
    }

    // Single-row table: UPDATE the existing row, and only INSERT when the row
    // is missing (a bare INSERT..ON CONFLICT would trip NOT NULL on `name`).
    const existing = await query('select id from public.site_settings where id = 1');
    let rows;

    if (existing.rows[0]) {
      const columns = Object.keys(data);
      const values = columns.map((column) => data[column]);
      values.push(1);
      const assignments = columns.map((column, index) => `${column} = $${index + 1}`);
      const result = await query(
        `update public.site_settings set ${assignments.join(', ')}, updated_at = now()
         where id = $${values.length}
         returning *`,
        values
      );
      rows = result.rows;
    } else {
      const insertData = {
        id: 1,
        name: 'Canyoning Bali',
        url: process.env.SITE_URL || '',
        ...data,
      };
      const columns = Object.keys(insertData);
      const values = columns.map((column) => insertData[column]);
      const placeholders = columns.map((_, index) => `$${index + 1}`);
      const result = await query(
        `insert into public.site_settings (${columns.join(', ')}) values (${placeholders.join(', ')})
         on conflict (id) do nothing returning *`,
        values
      );
      rows = result.rows;
    }

    // Only drop the Google cache when the Google config actually changed.
    // Invalidating on every settings save (phone number, announcement text, …)
    // forces a fresh Places call on the next page view, which is what drained
    // the daily quota in the first place.
    if (GOOGLE_KEYS.some((key) => data[key] !== undefined)) {
      await clearCache();
    }
    if (data.tripadvisor_api_key !== undefined || data.tripadvisor_location_id !== undefined) {
      clearTripadvisorCache();
    }
    await writeAudit(req, { action: 'update', entity: 'settings', entityId: 1, diff: Object.keys(data) });
    res.json({ success: true, settings: present(rows[0]) });
  })
);

/**
 * Saves the Google config, then immediately resolves the place and pulls the
 * rating + reviews so the admin sees the result without waiting for the cache.
 */
router.post(
  '/google/test',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const stored = await query(
      'select google_api_key, google_place_id, google_mode from public.site_settings where id = 1'
    );
    const row = stored.rows[0] || {};
    const typed = asText(body.google_api_key, 300);
    const apiKey = typed && typed !== MASK ? typed : (row.google_api_key || '').trim();

    if (!apiKey) throw httpError(400, 'Add a Google Places API key first.');

    const query_ = asText(body.google_query, 200) || 'Canyoning Bali';
    const mode = asText(body.google_mode, 10) || row.google_mode || 'auto';
    let placeId = asText(body.google_place_id, 200) || (mode === 'manual' ? row.google_place_id || '' : '');
    let resolvedName = null;

    if (!placeId) {
      try {
        const found = await resolvePlaceId(apiKey, query_);
        placeId = found.id;
        resolvedName = found.name;
      } catch (error) {
        await query(
          `update public.site_settings
              set google_last_error = $1, google_resolved_at = now()
            where id = 1`,
          [error.message.slice(0, 300)]
        );
        throw httpError(502, error.message);
      }
    }

    await query(
      `update public.site_settings
          set google_api_key = $1,
              google_place_id = $2,
              google_query = $3,
              google_resolved_at = now(),
              google_last_error = null
        where id = 1`,
      [apiKey, placeId, query_]
    );

    await clearCache();
    const data = await getGoogleReviews({ force: true });
    if (!data) {
      const { rows } = await query('select google_last_error from public.site_settings where id = 1');
      throw httpError(502, rows[0]?.google_last_error || 'Google returned no data.');
    }

    await writeAudit(req, { action: 'update', entity: 'settings', entityId: 1, diff: ['google_test'] });
    res.json({ success: true, placeId, resolvedName, google: data });
  })
);

/**
 * Saves the Tripadvisor config, then immediately pulls the location rating and
 * reviews so the admin can see whether the key and Location ID are accepted.
 */
router.post(
  '/tripadvisor/test',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const stored = await query(
      'select tripadvisor_api_key, tripadvisor_location_id, tripadvisor_mode from public.site_settings where id = 1'
    );
    const row = stored.rows[0] || {};
    const typed = asText(body.tripadvisor_api_key, 300);
    const apiKey = typed && typed !== MASK ? typed : (row.tripadvisor_api_key || '').trim();
    const locationId =
      asText(body.tripadvisor_location_id, 60) || (row.tripadvisor_location_id || '').trim();

    if (!apiKey) throw httpError(400, 'Add a Tripadvisor Terra API key first.');
    if (!locationId) throw httpError(400, 'Add the Tripadvisor Location ID first.');

    await query(
      `update public.site_settings
          set tripadvisor_api_key = $1,
              tripadvisor_location_id = $2,
              tripadvisor_mode = 'on',
              tripadvisor_resolved_at = now(),
              tripadvisor_last_error = null
        where id = 1`,
      [apiKey, locationId]
    );

    clearTripadvisorCache();
    const data = await getTripadvisorReviews({ force: true });
    if (!data) {
      const { rows } = await query(
        'select tripadvisor_last_error from public.site_settings where id = 1'
      );
      throw httpError(502, rows[0]?.tripadvisor_last_error || 'Tripadvisor returned no data.');
    }

    await writeAudit(req, {
      action: 'update',
      entity: 'settings',
      entityId: 1,
      diff: ['tripadvisor_test'],
    });
    res.json({ success: true, locationId, tripadvisor: data });
  })
);

export default router;
