import { query } from './db.js';
import { renderNotification } from './emailTemplates.js';
import { renderBookingPdf, bookingPdfFilename } from './bookingPdf.js';

export async function queueNotification({ channel, recipient, template, payload = {} }) {
  if (!recipient) return null;
  try {
    const { rows } = await query(
      `insert into public.notifications (channel, recipient, template, payload)
       values ($1, $2, $3, $4) returning *`,
      [channel, recipient, template, JSON.stringify(payload)]
    );
    return rows[0];
  } catch (error) {
    console.error('Could not queue notification:', error.message);
    return null;
  }
}

function render(template, payload = {}) {
  const view = renderNotification(template, payload);
  return { subject: notificationSubject(template, payload), text: view.text, html: view.html };
}

/**
 * Attachments for one notification. Only the internal "new booking" alert gets
 * a PDF: it is the one mail the owner reads away from the desk and forwards to
 * a co-guide, so a self-contained summary is worth the extra bytes. Guest
 * mails stay text-only.
 *
 * Never let a PDF problem cost us the notification itself. If rendering throws
 * the email still goes out, just without the attachment, and the reason is
 * logged so it does not fail silently.
 */
async function attachmentsFor(template, payload = {}) {
  if (template !== 'booking_created') return null;
  const booking = payload.booking;
  if (!booking) return null;
  try {
    const bytes = await renderBookingPdf(booking);
    return [
      {
        filename: bookingPdfFilename(booking),
        content: Buffer.from(bytes).toString('base64'),
        contentType: 'application/pdf',
      },
    ];
  } catch (error) {
    console.error('Could not render booking PDF, sending email without it:', error.message);
    return null;
  }
}

/**
 * Subjects live here rather than in the HTML renderer because Resend needs
 * them separately, and WhatsApp ignores them entirely.
 */
function notificationSubject(template, payload = {}) {
  const booking = payload.booking || {};
  const contact = payload.contact || {};
  switch (template) {
    case 'booking_created':
      return `New booking request — ${booking.tourName || 'tour'} on ${booking.date || ''}`;
    case 'booking_confirmed':
      return `Payment received — ${booking.tourName || 'booking'}`;
    case 'customer_payment_received':
      return `Payment received — ${booking.tourName || 'your canyoning trip'}`;
    case 'contact_message':
      return `New contact message from ${contact.name || 'website visitor'}`;
    case 'reminder_h1':
      return `Your trip is tomorrow — ${booking.tourName || ''}`;
    case 'payment_expired':
      return `Payment window closed — ${booking.tourName || 'your booking'}`;
    case 'booking_accepted':
      return `Your ${booking.tourName || 'canyoning'} trip is confirmed`;
    default:
      return payload.subject || 'Canyoning Bali notification';
  }
}

/**
 * Sender address for every outgoing mail.
 *
 * Resend only accepts a `from` on a domain verified in the account; with the
 * shared `onboarding@resend.dev` sender it answers 403 "you can only send
 * testing emails to your own email address", so every real notification fails.
 * The default therefore points at the verified domain, and MAIL_FROM can still
 * override it per deployment.
 */
const DEFAULT_MAIL_FROM = 'Canyoning Bali <info@canyoningbali.web.id>';

/**
 * Reply-To for every outgoing mail.
 *
 * The sending domain (canyoningbali.web.id) has no MX record — it exists only
 * to satisfy Resend's sender verification. Without an explicit reply_to, a
 * guest who hits Reply composes mail to an address that cannot receive it, so
 * the reply silently disappears. Pointing replies at the real business inbox
 * makes the button work no matter which domain the mail left from.
 */
function replyToAddress() {
  return String(process.env.MAIL_REPLY_TO || '').trim() || 'info@canyoningbali.id';
}

async function sendEmail(to, subject, text, html = null, attachments = null) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not configured.');
  const from = String(process.env.MAIL_FROM || '').trim() || DEFAULT_MAIL_FROM;
  const body = {
    from,
    to: [to],
    subject,
    text,
    reply_to: replyToAddress(),
  };
  // Only attach HTML when the caller rendered it. Sending an empty html part
  // makes some clients show a blank message.
  if (html) body.html = html;
  // Resend wants base64 in `content` and the filename in `filename`.
  if (Array.isArray(attachments) && attachments.length) body.attachments = attachments;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const body = await response.text();
    // 403 with this wording means the `from` domain is not verified (or the key
    // can only mail its own address). Say so, because the raw Resend message
    // reads like a credential problem and sends people hunting the API key.
    if (response.status === 403 && /verify|testing emails/i.test(body)) {
      throw new Error(
        `Email provider error (403): sender "${from}" is not on a verified Resend domain, ` +
          `or this API key may only send to its own address. Verify the domain at resend.com/domains ` +
          `and set MAIL_FROM to an address on it. Provider said: ${body.slice(0, 200)}`
      );
    }
    throw new Error(`Email provider error (${response.status}): ${body.slice(0, 200)}`);
  }
}

async function sendWhatsApp(to, text) {
  const token = process.env.FONNTE_TOKEN;
  if (!token) throw new Error('FONNTE_TOKEN is not configured.');
  const response = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ target: to, message: text, countryCode: '62' }).toString(),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WhatsApp provider error (${response.status}): ${body.slice(0, 200)}`);
  }
}

/**
 * Queues H-1 reminders for confirmed bookings happening tomorrow that do not
 * already have a reminder queued or sent. Idempotent: safe to run repeatedly,
 * e.g. from a cron job every few hours.
 */
export async function queueReminders() {
  try {
    const { rows } = await query(
      `insert into public.notifications (channel, recipient, template, payload)
       select 'email', b.email, 'reminder_h1',
              jsonb_build_object('booking', jsonb_build_object(
                'id', b.id,
                'name', b.name,
                'date', b.date::text,
                'tourName', b.tour_name,
                'people', b.people,
                'pickupName', b.pickup_name,
                'total', b.total
              ))
       from public.booking_requests b
       where b.status = 'confirmed'
         and b.date = current_date + 1
         and coalesce(b.email, '') <> ''
         and not exists (
           select 1 from public.notifications n
           where n.template = 'reminder_h1'
             and n.recipient = b.email
             and n.payload -> 'booking' ->> 'id' = b.id::text
         )
       returning id`
    );
    return rows.length;
  } catch (error) {
    console.error('Could not queue reminders:', error.message);
    return 0;
  }
}

/**
 * Sends queued notifications. Safe to call from a cron job: each row is
 * marked sent/failed independently so one bad recipient cannot block others.
 *
 * Pass `ids` to send only specific rows — the payment callback uses this to
 * deliver the confirmation immediately instead of waiting for the cron, which
 * on the Vercel Hobby plan only runs once a day.
 */
export async function dispatchQueued(limit = 20, { ids = null } = {}) {
  const params = [];
  let filter = '';
  if (Array.isArray(ids) && ids.length) {
    params.push(ids);
    filter = `and id = any($${params.length}::bigint[])`;
  }
  params.push(limit);

  const { rows } = await query(
    `select * from public.notifications
     where status = 'queued' and attempts < 3 ${filter}
     order by created_at
     limit $${params.length}`,
    params
  );

  let sent = 0;
  let failed = 0;

  for (const item of rows) {
    try {
      // Render inside the try: a malformed payload used to throw before the
      // per-row error handling, which aborted the whole batch and left every
      // later notification unsent (the cron would then hit the same row again
      // forever). Rendering per row keeps one bad payload to one failure.
      const { subject, text, html } = render(item.template, item.payload);
      if (item.channel === 'email') {
        const attachments = await attachmentsFor(item.template, item.payload);
        await sendEmail(item.recipient, subject, text, html, attachments);
      } else if (item.channel === 'whatsapp') {
        await sendWhatsApp(item.recipient, text);
      } else {
        throw new Error(`Unsupported channel: ${item.channel}`);
      }
      await query(
        `update public.notifications
         set status = 'sent', sent_at = now(), attempts = attempts + 1, error = null
         where id = $1`,
        [item.id]
      );
      sent += 1;
    } catch (error) {
      await query(
        `update public.notifications
         set status = case when attempts + 1 >= 3 then 'failed' else 'queued' end,
             attempts = attempts + 1,
             error = $2
         where id = $1`,
        [item.id, error.message]
      );
      failed += 1;
    }
  }

  return { processed: rows.length, sent, failed };
}

/**
 * Marks pending payments whose DOKU window has closed as expired, then
 * queues a "payment expired" email to the guest when we have one. Before this
 * job existed a pending payment stayed pending forever and the payment-result
 * page showed "pending" days after the transaction was dead.
 *
 * Idempotent: only rows still `pending` and past `expires_at` are touched, so
 * running it repeatedly (e.g. the Vercel cron) is safe.
 */
export async function expireStalePayments() {
  const { rows } = await query(
    `with stale as (
       update public.payments
          set status = 'expired', updated_at = now()
        where status = 'pending'
          and expires_at is not null
          and expires_at < now()
        returning id, booking_id
     )
     select s.id, s.booking_id,
            b.tour_name, b.name, b.email, b.date, b.people, b.total
       from stale s
       join public.booking_requests b on b.id = s.booking_id`
  );

  if (!rows.length) return { expired: 0 };

  const settings = await query('select notify_customer_email from public.site_settings where id = 1');
  const notifyCustomer = settings.rows[0]?.notify_customer_email !== false;

  for (const row of rows) {
    if (!notifyCustomer || !row.email) continue;
    await queueNotification({
      channel: 'email',
      recipient: row.email,
      template: 'payment_expired',
      payload: {
        booking: {
          id: row.booking_id,
          name: row.name,
          tourName: row.tour_name,
          date: row.date ? String(row.date).slice(0, 10) : null,
          people: row.people,
          total: Number(row.total),
        },
      },
    });
  }

  return { expired: rows.length };
}