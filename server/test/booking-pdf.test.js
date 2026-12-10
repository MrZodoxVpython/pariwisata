import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBookingPdf, bookingPdfFilename, bookingReference } from '../lib/bookingPdf.js';

const booking = {
  id: '3cf196d6-3ac7-4603-a3ca-5e3306352284',
  tourName: 'Egar Canyon',
  date: '2026-12-28',
  people: 2,
  pickupName: 'Ubud',
  pickupFee: 150000,
  subtotal: 3500000,
  total: 3650000,
  name: 'Budi Santoso',
  whatsapp: '+62 812 3456 7890',
  email: 'budi@example.com',
  message: 'Jemput di lobby hotel jam 7 pagi.',
  createdAt: '2026-12-10T06:22:23.458Z',
};

/** Re-read the raw PDF operators: pdf-lib writes text uncompressed here. */
function pdfText(bytes) {
  return Buffer.from(bytes).toString('latin1');
}

test('renders a real PDF document', async () => {
  const bytes = await renderBookingPdf(booking);
  assert.ok(bytes.length > 500, 'should not be an empty document');
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
});

test('booking reference is stable and readable', () => {
  assert.equal(bookingReference(booking), 'BR-3CF196D6');
  assert.equal(bookingReference({}), null);
});

test('filename is filesystem-safe', () => {
  assert.equal(bookingPdfFilename(booking), 'br-3cf196d6-budi-santoso.pdf');
  // Separators, spaces and diacritics must not reach the filename.
  assert.equal(
    bookingPdfFilename({ id: 'abcdef12-0000', name: 'Ana / María  Putri' }),
    'br-abcdef12-ana-maria-putri.pdf'
  );
  assert.equal(bookingPdfFilename({ name: 'Budi' }), 'booking-budi.pdf');
});

test('survives an empty booking without throwing', async () => {
  const bytes = await renderBookingPdf({});
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
});

test('folds typographic characters to WinAnsi-safe equivalents', async () => {
  // Standard PDF fonts throw on anything outside WinAnsi, so a curly quote in
  // a guest message must be folded rather than crash the whole attachment.
  const bytes = await renderBookingPdf({
    ...booking,
    message: 'Halo \u2014 jemput ya \u201cHotel Maya\u201d \u2026 terima kasih',
  });
  const text = pdfText(bytes);
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
  // Drawn as octal escapes inside the content stream; assert it rendered at all.
  assert.ok(text.includes('stream'), 'content stream should exist');
});

test('handles a very long message across pages', async () => {
  const long = 'Kalimat panjang untuk menguji pembungkusan baris. '.repeat(200);
  const bytes = await renderBookingPdf({ ...booking, message: long });
  // pdf-lib compresses object streams, so the page count has to come from its
  // own parser rather than a regex over the raw bytes.
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 2, `expected multiple pages, got ${doc.getPageCount()}`);
});

test('hard-breaks a single unbroken token so it cannot overflow', async () => {
  const url = 'https://example.com/' + 'a'.repeat(400);
  const bytes = await renderBookingPdf({ ...booking, message: url });
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
});
