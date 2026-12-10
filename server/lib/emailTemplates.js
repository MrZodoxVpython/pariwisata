/**
 * HTML email rendering for every notification.
 *
 * Why this file exists: the old `toHtml()` in notifications.js wrapped each
 * line of the plain-text body in a <p>, so a booking request arrived as a wall
 * of grey text with no branding. A booking request is the most important
 * message this site sends, so it now arrives as a proper card: brand header,
 * labelled data rows, call to action, footer with real contact details.
 *
 * Constraints that shaped the markup:
 *   - Table layout with inline styles only. Gmail strips <style> in some
 *     contexts and Outlook for Windows barely supports flexbox/grid.
 *   - No external CSS, no web fonts, no scripts.
 *   - The logo is a remote image, so it carries `alt` text and a fixed height:
 *     with images blocked (the default in many clients) the mail still reads.
 */

const BRAND = {
  primary: '#0093DD',
  dark: '#0079B9',
  ink: '#1D2C35',
  muted: '#5B6B75',
  line: '#E3E8EC',
  surface: '#F5F8FA',
  canvas: '#EEF2F5',
};

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/**
 * Absolute base URL for links and the logo. Emails are opened outside the
 * browser, so relative paths are useless. PUBLIC_SITE_URL is the explicit
 * setting; the deployed host is the fallback so this works without new config.
 */
function siteBaseUrl() {
  const raw = process.env.PUBLIC_SITE_URL || 'https://pariwisata-sooty.vercel.app';
  return String(raw).trim().replace(/\/+$/, '');
}

/**
 * PNG, not WebP. Outlook for Windows uses the Word rendering engine and cannot
 * decode WebP at all, so a WebP logo shows as a broken-image box for a large
 * slice of corporate inboxes. The .png variant is generated from the source
 * asset at 192px to keep the message small.
 */
function logoUrl() {
  return `${siteBaseUrl()}/assets/canyoning-bali-logo-192.png`;
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function moneyIdr(value) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

/** A labelled row: small grey caps label above a readable value. */
function row(label, value, { strong = false } = {}) {
  if (value === null || value === undefined || value === '') return '';
  const colour = strong ? BRAND.ink : BRAND.ink;
  const weight = strong ? '700' : '400';
  return `<tr>
        <td style="padding:10px 0;border-bottom:1px solid ${BRAND.line};vertical-align:top;width:38%">
          <div style="font-family:${FONT};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${BRAND.muted};font-weight:600">${esc(label)}</div>
        </td>
        <td style="padding:10px 0;border-bottom:1px solid ${BRAND.line};vertical-align:top">
          <div style="font-family:${FONT};font-size:15px;line-height:1.5;color:${colour};font-weight:${weight}">${esc(value)}</div>
        </td>
      </tr>`;
}

/**
 * Multi-line free text, keeping the caller's line breaks.
 *
 * Emits its own <table> rather than a bare <tr>: the caller concatenates this
 * after a closed data table, and a <tr> outside <table> is invalid markup that
 * Gmail and Outlook render unpredictably.
 */
function messageBlock(label, value) {
  if (!value) return '';
  const html = esc(value).replace(/\n/g, '<br />');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px">
      <tr>
        <td>
          <div style="font-family:${FONT};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${BRAND.muted};font-weight:600;margin-bottom:6px">${esc(label)}</div>
          <div style="font-family:${FONT};font-size:15px;line-height:1.6;color:${BRAND.ink};background:${BRAND.surface};border-left:3px solid ${BRAND.primary};padding:12px 14px;border-radius:4px">${html}</div>
        </td>
      </tr>
    </table>`;
}

/** Full-width rounded call-to-action button. */
function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0 0">
      <tr>
        <td style="border-radius:6px;background:${BRAND.primary}">
          <a href="${esc(href)}" style="display:inline-block;padding:13px 24px;font-family:${FONT};font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:6px">${esc(label)}</a>
        </td>
      </tr>
    </table>`;
}

/**
 * Shell shared by every template: preheader, brand bar, content card, footer.
 * `accent` tints the thin rule under the brand bar so each template is
 * recognisable at a glance without changing the layout.
 */
function shell({ preheader, heading, intro, body, accent = BRAND.primary }) {
  // The logo artwork is dark (grey wordmark, mid-blue mark) and the brand bar
  // is near-black, so the mark was effectively invisible at 1.4:1 contrast.
  // It sits on a white rounded tile instead; the tile also gives the PNG a
  // defined box, which keeps Outlook from collapsing the image.
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="color-scheme" content="light" />
<title>${esc(heading)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.canvas}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BRAND.canvas};padding:24px 12px">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgba(16,32,44,.08)">
        <tr>
          <td style="background:${BRAND.ink};padding:18px 28px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td align="left" style="vertical-align:middle">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="background:#FFFFFF;border-radius:8px;padding:7px 10px;line-height:0">
                        <img src="${logoUrl()}" alt="Canyoning Bali" height="30" width="30" style="height:30px;width:30px;display:block;border:0" />
                      </td>
                    </tr>
                  </table>
                </td>
                <td align="right" style="vertical-align:middle;font-family:${FONT};font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8FA5B1">Canyoning Bali</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr><td style="height:3px;background:${accent};line-height:3px;font-size:0">&nbsp;</td></tr>
        <tr>
          <td style="padding:28px 28px 8px 28px">
            <h1 style="margin:0 0 8px 0;font-family:${FONT};font-size:21px;line-height:1.3;color:${BRAND.ink};font-weight:700">${esc(heading)}</h1>
            ${intro ? `<p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.6;color:${BRAND.muted}">${esc(intro)}</p>` : ''}
          </td>
        </tr>
        <tr>
          <td style="padding:16px 28px 28px 28px">
            ${body}
          </td>
        </tr>
        <tr>
          <td style="padding:20px 28px;background:${BRAND.surface};border-top:1px solid ${BRAND.line}">
            <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${BRAND.muted}">
              <strong style="color:${BRAND.ink}">Canyoning Bali</strong><br />
              WhatsApp +62 813 3957 8001 · info@canyoningbali.id<br />
              <a href="${siteBaseUrl()}" style="color:${BRAND.dark};text-decoration:none">${esc(siteBaseUrl().replace(/^https?:\/\//, ''))}</a>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

/** Internal alert: a new booking request arrived from the website. */
function bookingCreated({ booking = {} }) {
  const adminUrl = `${siteBaseUrl()}/admin/bookings`;
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || '-'),
    row('Guests', booking.people ? `${booking.people} guest(s)` : '-'),
    row('Total', moneyIdr(booking.total), { strong: true }),
    row('Pickup', booking.pickupName || 'Not selected'),
    row('Name', booking.name || '-'),
    row('WhatsApp', booking.whatsapp || '-'),
    row('Email', booking.email || '-'),
    row('Reference', booking.id ? String(booking.id).slice(0, 8).toUpperCase() : null),
  ].join('');

  return shell({
    preheader: `New booking · ${booking.tourName || 'Tour'} · ${booking.date || ''}`,
    heading: 'New booking request',
    intro: 'A guest has just submitted a booking request from the website. Confirm availability and reach out on WhatsApp.',
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      ${messageBlock('Message from the guest', booking.message)}
      ${button(adminUrl, 'Open booking in admin')}`,
  });
}

/** Internal alert: a contact form message arrived. */
function contactMessage({ contact = {} }) {
  const adminUrl = `${siteBaseUrl()}/admin/messages`;
  const rows = [
    row('Name', contact.name || '-'),
    row('WhatsApp', contact.whatsapp || '-'),
    row('Email', contact.email || '-'),
    row('Preferred date', contact.preferredDate || '-'),
    row('Guests', contact.people || '-'),
  ].join('');

  return shell({
    preheader: `New contact message from ${contact.name || 'a visitor'}`,
    heading: 'New contact message',
    intro: 'Someone used the contact form on the website. Reply directly to bring them in.',
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      ${messageBlock('Message', contact.message)}
      ${button(adminUrl, 'Open messages in admin')}`,
    accent: '#1F9D6B',
  });
}

/** Internal alert: money arrived for a booking. */
function bookingConfirmed({ booking = {}, payment = {} }) {
  const adminUrl = `${siteBaseUrl()}/admin/payments`;
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || '-'),
    row('Guests', booking.people ? `${booking.people} guest(s)` : '-'),
    row('Amount', moneyIdr(payment.amount ?? booking.total), { strong: true }),
    row('Guest', booking.name || '-'),
    row('WhatsApp', booking.whatsapp || '-'),
    row('Status', 'Paid'),
  ].join('');

  return shell({
    preheader: `Payment received · ${booking.tourName || 'Tour'}`,
    heading: 'Payment received',
    intro: 'The booking is now confirmed. The guest has been notified separately.',
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      ${button(adminUrl, 'Open payments in admin')}`,
    accent: '#1F9D6B',
  });
}

/** Guest-facing: their payment landed and the trip is locked in. */
function customerPaymentReceived({ booking = {}, payment = {} }) {
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || '-'),
    row('Guests', booking.people ? `${booking.people} guest(s)` : '-'),
    row('Amount paid', moneyIdr(payment.amount ?? booking.total), { strong: true }),
    row('Plan', payment.plan === 'deposit' ? '25% deposit' : payment.plan === 'full' ? 'Full payment' : null),
    row('Reference', payment.merchantOrderId),
  ].join('');

  return shell({
    preheader: `Your ${booking.tourName || 'canyoning'} trip is confirmed`,
    heading: `You are booked, ${booking.name || 'friend'}!`,
    intro: 'We have received your payment and your spot is secured. We will contact you on WhatsApp with the start time and pickup details.',
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      <p style="margin:20px 0 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${BRAND.muted}">Bring a swimsuit, a towel and dry clothes. See you soon.</p>
      ${button(`${siteBaseUrl()}/`, 'Visit our website')}`,
    accent: '#1F9D6B',
  });
}

/** Guest-facing: booking accepted, no payment yet. */
function bookingAccepted({ booking = {} }) {
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || '-'),
    row('Guests', booking.people ? `${booking.people} guest(s)` : '-'),
    row('Total', moneyIdr(booking.total)),
  ].join('');

  return shell({
    preheader: `Your ${booking.tourName || 'canyoning'} trip is confirmed`,
    heading: 'Your trip is confirmed',
    intro: `Hi ${booking.name || 'there'}, your booking is confirmed. We will contact you on WhatsApp to arrange pickup.`,
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      ${button(`${siteBaseUrl()}/`, 'Visit our website')}`,
  });
}

/** Guest-facing: tomorrow's trip reminder. */
function reminderH1({ booking = {} }) {
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || 'Tomorrow'),
    row('Pickup', booking.pickupName || 'We will confirm on WhatsApp'),
  ].join('');

  return shell({
    preheader: `Tomorrow · ${booking.tourName || 'your canyoning trip'}`,
    heading: 'Your trip is tomorrow',
    intro: `Hi ${booking.name || 'there'}, a quick reminder before we meet.`,
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      <p style="margin:20px 0 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${BRAND.muted}">Bring a swimsuit, a towel and dry clothes. See you soon.</p>`,
    accent: '#F0A32B',
  });
}

/** Guest-facing: the payment window closed before we were paid. */
function paymentExpired({ booking = {} }) {
  const rows = [
    row('Tour', booking.tourName || '-'),
    row('Date', booking.date || '-'),
    row('Guests', booking.people ? `${booking.people} guest(s)` : '-'),
    row('Charged', 'No charge was taken', { strong: true }),
  ].join('');

  return shell({
    preheader: `Payment window closed · ${booking.tourName || 'your booking'}`,
    heading: 'Your payment window closed',
    intro: `Hi ${booking.name || 'there'}, the payment window for your booking closed before the payment arrived. No charge was taken.`,
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      <p style="margin:20px 0 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${BRAND.muted}">Still keen? Start a new payment from the booking form, or reply to this email and we will help you sort it out.</p>
      ${button(`${siteBaseUrl()}/packages`, 'Book again')}`,
    accent: '#D9534F',
  });
}

/**
 * Renders one notification. Returns plain text (for the `text/plain` part and
 * for WhatsApp, which cannot show HTML) plus the HTML email body.
 */
export function renderNotification(template, payload = {}) {
  const ctx = {
    booking: payload.booking || {},
    contact: payload.contact || {},
    payment: payload.payment || {},
  };

  switch (template) {
    case 'booking_created':
      return { ...ctx, html: bookingCreated(ctx), text: bookingCreatedText(ctx.booking) };
    case 'contact_message':
      return { ...ctx, html: contactMessage(ctx), text: contactMessageText(ctx.contact) };
    case 'booking_confirmed':
      return { ...ctx, html: bookingConfirmed(ctx), text: bookingConfirmedText(ctx) };
    case 'customer_payment_received':
      return { ...ctx, html: customerPaymentReceived(ctx), text: customerPaymentReceivedText(ctx) };
    case 'booking_accepted':
      return { ...ctx, html: bookingAccepted(ctx), text: bookingAcceptedText(ctx.booking) };
    case 'reminder_h1':
      return { ...ctx, html: reminderH1(ctx), text: reminderH1Text(ctx.booking) };
    case 'payment_expired':
      return { ...ctx, html: paymentExpired(ctx), text: paymentExpiredText(ctx.booking) };
    default:
      return {
        ...ctx,
        html: shell({
          preheader: payload.subject || 'Canyoning Bali',
          heading: payload.subject || 'Canyoning Bali notification',
          intro: '',
          body: `<p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.6;color:${BRAND.ink}">${esc(payload.text || JSON.stringify(payload))}</p>`,
        }),
        text: payload.text || JSON.stringify(payload),
      };
  }
}

/* ------------------------------------------------------------------ */
/* Plain-text fallbacks                                                */
/*                                                                    */
/* The email is sent as multipart (HTML + text). A real text part is   */
/* what keeps it out of spam filters, and WhatsApp can only send text. */
/* ------------------------------------------------------------------ */

function lines(pairs) {
  return pairs.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([k, v]) => `${k}: ${v}`);
}

function bookingCreatedText(booking = {}) {
  return [
    'New booking request from the website.',
    '',
    ...lines([
      ['Tour', booking.tourName || '-'],
      ['Date', booking.date || '-'],
      ['Guests', booking.people],
      ['Total', moneyIdr(booking.total)],
      ['Pickup', booking.pickupName || 'Not selected'],
      ['Name', booking.name || '-'],
      ['WhatsApp', booking.whatsapp || '-'],
      ['Email', booking.email || '-'],
    ]),
    ...(booking.message ? ['', 'Message:', booking.message] : []),
    '',
    `Open the admin panel to confirm: ${siteBaseUrl()}/admin/bookings`,
  ].join('\n');
}

function contactMessageText(contact = {}) {
  return [
    'New contact message from the website.',
    '',
    ...lines([
      ['Name', contact.name || '-'],
      ['WhatsApp', contact.whatsapp || '-'],
      ['Email', contact.email || '-'],
      ['Preferred date', contact.preferredDate || '-'],
      ['Guests', contact.people],
    ]),
    ...(contact.message ? ['', 'Message:', contact.message] : []),
    '',
    `Open the admin panel: ${siteBaseUrl()}/admin/messages`,
  ].join('\n');
}

function bookingConfirmedText({ booking = {}, payment = {} }) {
  return [
    'Payment received. The booking is confirmed.',
    '',
    ...lines([
      ['Tour', booking.tourName || '-'],
      ['Date', booking.date || '-'],
      ['Guests', booking.people],
      ['Amount', moneyIdr(payment.amount ?? booking.total)],
      ['Guest', booking.name || '-'],
      ['WhatsApp', booking.whatsapp || '-'],
    ]),
    '',
    `Open the admin panel: ${siteBaseUrl()}/admin/payments`,
  ].join('\n');
}

function customerPaymentReceivedText({ booking = {}, payment = {} }) {
  return [
    `Hi ${booking.name || 'there'},`,
    '',
    'We have received your payment. Your booking is confirmed.',
    '',
    ...lines([
      ['Tour', booking.tourName || '-'],
      ['Date', booking.date || '-'],
      ['Guests', booking.people],
      ['Amount paid', moneyIdr(payment.amount ?? booking.total)],
      ['Plan', payment.plan === 'deposit' ? '25% deposit' : payment.plan === 'full' ? 'Full payment' : null],
      ['Reference', payment.merchantOrderId],
    ]),
    '',
    'We will contact you on WhatsApp with the start time and pickup details.',
    'Bring a swimsuit, a towel and dry clothes.',
    '',
    'Thank you for booking with Canyoning Bali.',
    siteBaseUrl(),
  ].join('\n');
}

function bookingAcceptedText(booking = {}) {
  return [
    `Hi ${booking.name || 'there'},`,
    '',
    'Your booking is confirmed.',
    '',
    ...lines([
      ['Tour', booking.tourName || '-'],
      ['Date', booking.date || '-'],
      ['Guests', booking.people],
      ['Total', moneyIdr(booking.total)],
    ]),
    '',
    'We will contact you on WhatsApp with pickup details.',
    '',
    'Canyoning Bali',
  ].join('\n');
}

function reminderH1Text(booking = {}) {
  return [
    `Hi ${booking.name || 'there'},`,
    '',
    `A quick reminder that your ${booking.tourName || 'canyoning'} trip is tomorrow, ${booking.date || ''}.`,
    `Pickup: ${booking.pickupName || 'we will confirm on WhatsApp'}`,
    '',
    'Bring a swimsuit, towel and dry clothes. See you soon!',
    '',
    'Canyoning Bali',
  ].join('\n');
}

function paymentExpiredText(booking = {}) {
  return [
    `Hi ${booking.name || 'there'},`,
    '',
    `The payment window for your ${booking.tourName || 'canyoning'} booking has closed before we received the payment.`,
    'No charge was taken.',
    '',
    'If you still want to go ahead, start a new payment from the booking form or reply to this message and we will help.',
    '',
    siteBaseUrl(),
  ].join('\n');
}
