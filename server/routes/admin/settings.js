import { Router } from 'express';
import { query } from '../../lib/db.js';
import { asyncHandler, httpError } from '../../lib/http.js';
import { writeAudit } from '../../lib/audit.js';
import { asBool, asNullableText, asText } from './_helpers.js';
import { getGoogleReviews, resolvePlaceId, clearCache } from '../../lib/googleReviews.js';

const router = Router();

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
  const { google_api_key: key, ...rest } = row;
  return { ...rest, google_api_key: key ? MASK : '', google_api_key_set: Boolean(key) };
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
    if (req.body.google_mode !== undefined) {
      const mode = asText(req.body.google_mode, 10);
      data.google_mode = ['auto', 'manual', 'off'].includes(mode) ? mode : 'auto';
    }
    // An unchanged masked key means "keep what is stored"; an empty string clears it.
    if (req.body.google_api_key !== undefined) {
      const key = asText(req.body.google_api_key, 300);
      if (key === MASK) delete data.google_api_key;
      else data.google_api_key = key || null;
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
        url: 'https://canyoningbali.com/',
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

    clearCache();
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

    clearCache();
    const data = await getGoogleReviews({ force: true });
    if (!data) {
      const { rows } = await query('select google_last_error from public.site_settings where id = 1');
      throw httpError(502, rows[0]?.google_last_error || 'Google returned no data.');
    }

    await writeAudit(req, { action: 'update', entity: 'settings', entityId: 1, diff: ['google_test'] });
    res.json({ success: true, placeId, resolvedName, google: data });
  })
);

export default router;
