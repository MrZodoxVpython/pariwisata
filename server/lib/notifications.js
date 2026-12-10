import { query } from './db.js';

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

function money(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(
    Number(value || 0)
  );
}

function render(template, payload = {}) {
  const booking = payload.booking || {};
  const contact = payload.contact || {};
  const payment = payload.payment || {};

  switch (template) {
    case 'booking_created':
      return {
        subject: `New booking request — ${booking.tourName || 'tour'} on ${booking.date || ''}`,
        text: [
          `New booking request from the website.`,
          ``,
          `Tour: ${booking.tourName || '-'}`,
          `Date: ${booking.date || '-'}`,
          `Guests: ${booking.people || '-'}`,
          `Total: ${money(booking.total)}`,
          `Name: ${booking.name || '-'}`,
          `WhatsApp: ${booking.whatsapp || '-'}`,
          `Email: ${booking.email || '-'}`,
          `Pickup: ${booking.pickupName || 'not selected'}`,
          `Message: ${booking.message || '-'}`,
          ``,
          `Open the admin panel to confirm this booking.`,
        ].join('\n'),
      };
    case 'booking_confirmed':
      return {
        subject: `Your ${booking.tourName || 'canyoning'} trip is confirmed`,
        text: [
          `Hi ${booking.name || 'there'},`,
          ``,
          `Your booking is confirmed.`,
          `Tour: ${booking.tourName || '-'}`,
          `Date: ${booking.date || '-'}`,
          `Guests: ${booking.people || '-'}`,
          `Total: ${money(booking.total)}`,
          ``,
          `We will contact you on WhatsApp with pickup details.`,
        ].join('\n'),
      };
    case 'customer_payment_received':
      return {
        subject: `Payment received — ${booking.tourName || 'your canyoning trip'}`,
        text: [
          `Hi ${booking.name || 'there'},`,
          ``,
          `We have received your payment. Your booking is confirmed.`,
          ``,
          `Tour: ${booking.tourName || '-'}`,
          `Date: ${booking.date || '-'}`,
          `Guests: ${booking.people || '-'}`,
          `Amount paid: ${money(payment.amount ?? booking.total)}`,
          payment.plan ? `Plan: ${payment.plan === 'deposit' ? '25% deposit' : 'full payment'}` : null,
          payment.merchantOrderId ? `Reference: ${payment.merchantOrderId}` : null,
          ``,
          `We will contact you on WhatsApp with the start time and pickup details.`,
          ``,
          `Thank you for booking with Canyoning Bali.`,
        ]
          .filter((line) => line !== null)
          .join('\n'),
      };
    case 'contact_message':
      return {
        subject: `New contact message from ${contact.name || 'website visitor'}`,
        text: [
          `New contact message.`,
          ``,
          `Name: ${contact.name || '-'}`,
          `WhatsApp: ${contact.whatsapp || '-'}`,
          `Email: ${contact.email || '-'}`,
          `Preferred date: ${contact.preferredDate || '-'}`,
          `Guests: ${contact.people || '-'}`,
          `Message: ${contact.message || '-'}`,
        ].join('\n'),
      };
    case 'reminder_h1':
      return {
        subject: `Your trip is tomorrow — ${booking.tourName || ''}`,
        text: [
          `Hi ${booking.name || 'there'},`,
          ``,
          `A quick reminder that your ${booking.tourName || 'canyoning'} trip is tomorrow, ${booking.date || ''}.`,
          `Pickup: ${booking.pickupName || 'we will confirm on WhatsApp'}`,
          ``,
          `Bring a swimsuit, towel and dry clothes. See you soon!`,
        ].join('\n'),
      };
    case 'payment_expired':
      return {
        subject: `Payment window closed — ${booking.tourName || 'your booking'}`,
        text: [
          `Hi ${booking.name || 'there'},`,
          ``,
          `The payment window for your ${booking.tourName || 'canyoning'} booking has closed before we received the payment.`,
          `No charge was taken.`,
          ``,
          `If you still want to go ahead, start a new payment from the booking form or reply to this message and we will help.`,
        ].join('\n'),
      };
    default:
      return {
        subject: payload.subject || 'Canyoning Bali notification',
        text: payload.text || JSON.stringify(payload),
      };
  }
}

function toHtml(text) {
  return `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#1f2933">${text
    .split('\n')
    .map((line) => (line ? `<p style="margin:0 0 8px">${escapeHtml(line)}</p>` : ''))
    .join('')}</div>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

async function sendEmail(to, subject, text) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not configured.');
  const from = String(process.env.MAIL_FROM || '').trim() || DEFAULT_MAIL_FROM;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
      html: toHtml(text),
    }),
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
    const { subject, text } = render(item.template, item.payload);
    try {
      if (item.channel === 'email') {
        await sendEmail(item.recipient, subject, text);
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