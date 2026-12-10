import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Booking request summary, attached to the internal "new booking" email.
 *
 * Why a PDF at all: the owner reads these on a phone, often between guests,
 * and needs one artefact to forward to a co-guide or print for the basecamp
 * clipboard. A PDF keeps the layout instead of relying on mail client
 * rendering, and it survives being forwarded to WhatsApp.
 *
 * Uses pdf-lib with the standard fonts, so there is no font file to ship and
 * the output stays a few kilobytes. The trade-off is WinAnsi encoding: text
 * is sanitised to Latin-1 before drawing (see pdfSafe).
 */

const A4 = [595.28, 841.89];
const MARGIN = 48;
const CONTENT_W = A4[0] - MARGIN * 2;

const COLOR = {
  ink: rgb(0.114, 0.173, 0.208), // #1D2C35
  primary: rgb(0, 0.576, 0.867), // #0093DD
  muted: rgb(0.357, 0.42, 0.459), // #5B6B75
  line: rgb(0.89, 0.91, 0.925), // #E3E8EC
  surface: rgb(0.961, 0.973, 0.98), // #F5F8FA
  white: rgb(1, 1, 1),
};

const SPECIAL = {
  '—': '-',
  '–': '-',
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '…': '...',
  '→': '->',
  '•': '-',
  '·': '-',
  '×': 'x',
  '≈': '~',
  '\u00a0': ' ',
};

/**
 * Standard PDF fonts only cover WinAnsi, and pdf-lib throws on any code point
 * outside it. Guest messages are free text (em dashes, curly quotes, the odd
 * CJK character), so fold what has a plain equivalent and drop the rest rather
 * than letting one character break the whole attachment.
 */
function pdfSafe(value) {
  let text = String(value == null ? '' : value);
  text = text.replace(/[—–’‘“”…→•·×≈\u00a0]/g, (c) => SPECIAL[c]);
  text = text.replace(/[^\t\n\r\x20-\x7e\xa0-\xff]/g, '');
  return text.replace(/\r\n?/g, '\n');
}

/** "2026-12-28" -> "28 Dec 2026". Falls back to the raw value if unparseable. */
function formatDate(value) {
  if (!value) return '-';
  const raw = String(value);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const date = new Date(dateOnly ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function moneyIdr(value) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

/**
 * Greedy word wrap measured with the actual font metrics, because pdf-lib has
 * no text layout engine. Long unbroken strings (URLs, email addresses) are
 * hard-broken so they cannot run off the page.
 */
function wrap(text, font, size, maxWidth) {
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

/** Reference shown to the owner and echoed in the email body: BR-3F9A2C1B. */
export function bookingReference(booking = {}) {
  if (!booking.id) return null;
  return 'BR-' + String(booking.id).replace(/-/g, '').slice(0, 8).toUpperCase();
}

/**
 * Renders a one-page (or, for a very long guest message, multi-page) summary
 * of a booking request. Returns a Uint8Array of PDF bytes.
 */
export async function renderBookingPdf(booking = {}) {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  const reference = bookingReference(booking);
  doc.setTitle(
    pdfSafe(`Booking request ${reference || ''} - ${booking.tourName || 'Tour'}`.trim())
  );
  doc.setAuthor('Canyoning Bali');
  doc.setSubject('Booking request');
  doc.setCreator('Canyoning Bali website');
  doc.setProducer('Canyoning Bali website');

  const top = A4[1];
  const bandH = 96;
  const state = { page: doc.addPage(A4), y: top - bandH - 34 };

  // Header band. The wordmark is drawn as text rather than embedding the PNG:
  // the logo asset lives in the static client bundle, which is not guaranteed
  // to ship inside the serverless function, and a missing font/image would
  // break the attachment at send time.
  const first = state.page;
  first.drawRectangle({ x: 0, y: top - bandH, width: A4[0], height: bandH, color: COLOR.ink });
  first.drawRectangle({ x: 0, y: top - bandH - 3, width: A4[0], height: 3, color: COLOR.primary });

  const brand = 'CANYONING BALI';
  first.drawText(brand, {
    x: MARGIN,
    y: top - 34,
    size: 9,
    font: bold,
    color: COLOR.primary,
  });
  // Letter-spacing by hand: pdf-lib has no tracking option, and the brand line
  // reads as a logo lockup only when it is spaced out.
  let sx = MARGIN + bold.widthOfTextAtSize(brand, 9) + 2;
  first.drawText('· BOOKING REQUEST', {
    x: sx,
    y: top - 34,
    size: 9,
    font: regular,
    color: rgb(0.56, 0.65, 0.69),
  });
  first.drawText(pdfSafe(booking.tourName || 'Tour booking'), {
    x: MARGIN,
    y: top - 62,
    size: 20,
    font: bold,
    color: COLOR.white,
  });

  const meta = [
    reference ? `Ref ${reference}` : null,
    `Received ${formatDate(booking.createdAt || new Date().toISOString())}`,
  ].filter(Boolean);
  let my = top - 58;
  for (const line of meta) {
    const w = regular.widthOfTextAtSize(line, 8.5);
    first.drawText(pdfSafe(line), {
      x: A4[0] - MARGIN - w,
      y: my,
      size: 8.5,
      font: regular,
      color: rgb(0.78, 0.84, 0.87),
    });
    my -= 12;
  }

  /* ---------------- layout helpers ---------------- */

  function newPage() {
    const page = doc.addPage(A4);
    page.drawRectangle({ x: 0, y: top - 44, width: A4[0], height: 44, color: COLOR.ink });
    page.drawRectangle({ x: 0, y: top - 47, width: A4[0], height: 3, color: COLOR.primary });
    const label = `Booking ${reference || ''} (continued)`.trim();
    page.drawText(pdfSafe(label), {
      x: MARGIN,
      y: top - 28,
      size: 9,
      font: bold,
      color: COLOR.white,
    });
    state.page = page;
    state.y = top - 47 - 30;
  }

  function ensure(needed) {
    const floor = MARGIN + 34; // leave room for the footer
    if (state.y - needed < floor) newPage();
  }

  function heading(label) {
    ensure(30);
    state.page.drawText(pdfSafe(label.toUpperCase()), {
      x: MARGIN,
      y: state.y - 8,
      size: 8,
      font: bold,
      color: COLOR.muted,
    });
    state.y -= 16;
    state.page.drawLine({
      start: { x: MARGIN, y: state.y },
      end: { x: A4[0] - MARGIN, y: state.y },
      thickness: 0.8,
      color: COLOR.line,
    });
    state.y -= 14;
  }

  function row(label, value, { strong = false } = {}) {
    const size = 10;
    const lineH = 14;
    const labelW = 118;
    const valueW = CONTENT_W - labelW;
    const font = strong ? bold : regular;
    const lines = wrap(pdfSafe(value || '-'), font, size, valueW);
    ensure(lines.length * lineH + 8);

    state.page.drawText(pdfSafe(label.toUpperCase()), {
      x: MARGIN,
      y: state.y - 8,
      size: 7.5,
      font: bold,
      color: COLOR.muted,
    });
    let lineY = state.y - 8;
    lines.forEach((line, index) => {
      state.page.drawText(line, {
        x: MARGIN + labelW,
        y: lineY,
        size,
        font,
        color: COLOR.ink,
      });
      if (index < lines.length - 1) lineY -= lineH;
    });
    state.y = Math.min(state.y, lineY) - lineH;
  }

  function paragraph(label, value) {
    const body = pdfSafe(value || '').trim();
    if (!body) return;
    heading(label);
    const size = 10;
    const lineH = 14.5;
    for (const line of wrap(body, regular, size, CONTENT_W)) {
      ensure(lineH);
      state.page.drawText(line, {
        x: MARGIN,
        y: state.y - size,
        size,
        font: regular,
        color: COLOR.ink,
      });
      state.y -= lineH;
    }
    state.y -= 6;
  }

  /* ---------------- body ---------------- */

  heading('Trip');
  row('Tour', booking.tourName);
  row('Date', formatDate(booking.date));
  row('Guests', booking.people ? `${booking.people} guest(s)` : '-');
  row('Pickup', booking.pickupName || 'Not selected');
  row('Subtotal', moneyIdr(booking.subtotal));
  if (Number(booking.pickupFee || 0) > 0) {
    row('Pickup fee', moneyIdr(booking.pickupFee));
  }
  row('Total', moneyIdr(booking.total), { strong: true });
  state.y -= 8;

  heading('Guest');
  row('Name', booking.name);
  row('WhatsApp', booking.whatsapp);
  row('Email', booking.email);
  state.y -= 8;

  paragraph('Message from the guest', booking.message);

  // Status note: this is a request, not yet a paid booking. Saying so on the
  // PDF stops it being mistaken for a confirmation once it has been forwarded.
  paragraph(
    'Status',
    'Request only - availability is not yet confirmed and no payment has been taken. ' +
      'Reply to the guest on WhatsApp, then confirm or decline in the admin panel.'
  );

  /* ---------------- footer ---------------- */

  const pages = doc.getPages();
  const generated = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date());

  pages.forEach((page, index) => {
    const footer = `Canyoning Bali · ${generated} UTC · Page ${index + 1} of ${pages.length}`;
    page.drawLine({
      start: { x: MARGIN, y: MARGIN + 18 },
      end: { x: A4[0] - MARGIN, y: MARGIN + 18 },
      thickness: 0.8,
      color: COLOR.line,
    });
    page.drawText(pdfSafe(footer), {
      x: MARGIN,
      y: MARGIN + 4,
      size: 7.5,
      font: regular,
      color: COLOR.muted,
    });
  });

  return doc.save();
}

/** Filename used for the attachment. */
export function bookingPdfFilename(booking = {}) {
  const ref = bookingReference(booking) || 'booking';
  // Strip diacritics before slugging: NFKD turns "í" into "i" plus a combining
  // mark, and a naive [^A-Za-z0-9] replace would turn that mark into a hyphen
  // ("mari-a"). Removing the marks first keeps "maria".
  const person = String(booking.name || 'guest')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
  return `${ref}-${person || 'guest'}.pdf`.toLowerCase();
}
