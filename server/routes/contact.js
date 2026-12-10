import { Router } from 'express';
import { query } from '../lib/db.js';
import { asyncHandler, httpError, isEmail, cleanString, isCalendarDate } from '../lib/http.js';
import { serializeContactMessage } from '../lib/serializers.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAdmin } from '../middleware/admin.js';
import { queueNotification, dispatchQueued } from '../lib/notifications.js';

const router = Router();

router.post(
  '/',
  rateLimit({ max: 10, windowMs: 10 * 60 * 1000 }),
  asyncHandler(async (req, res) => {
    const name = cleanString(req.body.name, 120);
    const email = cleanString(req.body.email, 200);
    const whatsapp = cleanString(req.body.whatsapp, 40);
    const preferredDate = cleanString(req.body.preferredDate || req.body.date, 10);
    const peopleRaw = req.body.people;
    const people = peopleRaw === '' || peopleRaw == null ? null : Number(peopleRaw);
    const tourId = cleanString(req.body.tourId || req.body.tour, 80);
    const message = cleanString(req.body.message, 3000);

    const errors = [];
    if (!name) errors.push({ field: 'name', message: 'Name is required' });
    if (email && !isEmail(email)) errors.push({ field: 'email', message: 'Email is not valid' });
    if (!whatsapp || whatsapp.replace(/\D/g, '').length < 7) {
      errors.push({ field: 'whatsapp', message: 'A valid WhatsApp number is required' });
    }
    if (preferredDate && !isCalendarDate(preferredDate)) {
      errors.push({ field: 'preferredDate', message: 'Date is not valid' });
    }
    if (people !== null && (!Number.isInteger(people) || people < 1 || people > 50)) {
      errors.push({ field: 'people', message: 'Guests must be between 1 and 50' });
    }
    if (errors.length) throw httpError(400, 'Validation failed', errors);

    const { rows } = await query(
      `insert into public.contact_messages
        (name, email, whatsapp, preferred_date, people, tour_id, message)
       values ($1,$2,$3,$4,$5,$6,$7)
       returning *`,
      [
        name,
        email || null,
        whatsapp,
        preferredDate || null,
        people,
        tourId || null,
        message || null,
      ]
    );

    const serialized = serializeContactMessage(rows[0]);

    const settings = await query('select notify_email, notify_whatsapp from public.site_settings where id = 1');
    const queued = [];
    if (settings.rows[0]?.notify_email) {
      queued.push(await queueNotification({
        channel: 'email',
        recipient: settings.rows[0].notify_email,
        template: 'contact_message',
        payload: { contact: serialized },
      }));
    }
    if (settings.rows[0]?.notify_whatsapp) {
      queued.push(await queueNotification({
        channel: 'whatsapp',
        recipient: settings.rows[0].notify_whatsapp,
        template: 'contact_message',
        payload: { contact: serialized },
      }));
    }

    // Send now instead of waiting for the daily cron: a contact message is
    // time-sensitive and the owner should hear about it within seconds. A
    // failure here is harmless — the rows stay queued and the cron retries.
    const queuedIds = queued.filter(Boolean).map((row) => row.id);
    if (queuedIds.length) {
      try {
        await dispatchQueued(queuedIds.length, { ids: queuedIds });
      } catch (error) {
        console.error('Immediate contact notification dispatch failed:', error.message);
      }
    }

    res.status(201).json({
      success: true,
      message: 'Message received. We will get back to you shortly.',
      contact: serialized,
    });
  })
);

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'select * from public.contact_messages order by created_at desc limit 500'
    );
    res.json({ success: true, messages: rows.map(serializeContactMessage) });
  })
);

export default router;