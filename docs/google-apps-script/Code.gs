/**
 * Canyoning Bali — Google Sheet receiver.
 *
 * Tempel file ini ke Apps Script yang terikat pada spreadsheet tujuan:
 *   1. Buka Google Sheet (kosong) milik client.
 *   2. Extensions → Apps Script.
 *   3. Hapus isi Code.gs, tempel seluruh file ini.
 *   4. Ganti SECRET di bawah dengan nilai SHEET_WEBHOOK_SECRET dari server.
 *   5. Deploy → New deployment → Web app
 *        Execute as: Me
 *        Who has access: Anyone
 *   6. Copy URL yang berakhiran /exec → set sebagai SHEET_WEBHOOK_URL di Vercel.
 *
 * Kontrak dengan server (server/lib/sheets.js):
 *   POST body JSON: { secret, columns: [...], values: [...] }
 *   Respons JSON:   { ok: true, row: <nomor baris> }  atau  { ok: false, error }
 *
 * Catatan: Apps Script tidak bisa membaca HTTP header, jadi secret dikirim di
 * body. Tanpa secret yang cocok, request ditolak supaya orang lain tidak bisa
 * menyuntik baris palsu ke spreadsheet client.
 */

// Harus sama dengan SHEET_WEBHOOK_SECRET di environment server.
var SECRET = 'GANTI-DENGAN-SHEET_WEBHOOK_SECRET';

// Nama sheet tujuan. Dibuat otomatis kalau belum ada.
var SHEET_NAME = 'Bookings';

// Opsional — hanya perlu kalau script ini STANDALONE (dibuat dari
// script.google.com/home), bukan dari Extensions → Apps Script di dalam Sheet.
// Ambil id dari URL spreadsheet: docs.google.com/spreadsheets/d/<ID>/edit
// Kalau script terikat pada Sheet, biarkan kosong.
var SPREADSHEET_ID = '';

// Baris pertama = header. Dipakai untuk mencocokkan urutan kolom.
var HEADER = [
  'Tanggal',
  'Order ID',
  'Nama',
  'Email',
  'WhatsApp',
  'Tour',
  'Tanggal Tour',
  'Peserta',
  'Pickup',
  'Amount',
  'Plan',
  'Method',
  'Status',
  'Paid At',
];

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json({ ok: false, error: 'Empty body' });
    }

    var body = JSON.parse(e.postData.contents);

    if (!SECRET || body.secret !== SECRET) {
      return json({ ok: false, error: 'Bad secret' });
    }

    // Dry run: open the spreadsheet, then stop. This is the only check that
    // catches a standalone script (no bound Sheet, no SPREADSHEET_ID), because
    // the secret is validated before anything touches the spreadsheet.
    // Deliberately does not call ensureHeader() — no row is written.
    if (body.dryRun === true) {
      var probe = getSheet();
      return json({
        ok: true,
        dryRun: true,
        sheet: SHEET_NAME,
        rows: probe.getLastRow(),
      });
    }

    var values = body.values;
    if (!Array.isArray(values) || values.length === 0) {
      return json({ ok: false, error: 'Missing values' });
    }

    var sheet = getSheet();
    ensureHeader(sheet);

    // Idempotensi: kalau Order ID sudah ada, jangan tambah baris kedua.
    var orderId = String(values[1] || '');
    if (orderId && orderExists(sheet, orderId)) {
      return json({ ok: true, row: -1, duplicate: true });
    }

    sheet.appendRow(values);
    return json({ ok: true, row: sheet.getLastRow() });
  } catch (error) {
    return json({ ok: false, error: String(error) });
  }
}

/** GET dipakai untuk smoke test di browser: memastikan Web App hidup. */
function doGet() {
  return json({ ok: true, service: 'canyoning-bali-sheet' });
}

function getSheet() {
  var spreadsheet = SPREADSHEET_ID
    ? SpreadsheetApp.openById(SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();

  // getActiveSpreadsheet() returns null for a standalone script, which would
  // otherwise fail with "Cannot read properties of null".
  if (!spreadsheet) {
    throw new Error(
      'Script ini tidak terikat pada spreadsheet. Isi SPREADSHEET_ID di atas, ' +
        'atau buat ulang script lewat Extensions → Apps Script dari dalam Sheet.'
    );
  }

  var sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }
  return sheet;
}

function ensureHeader(sheet) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADER);
    sheet.getRange(1, 1, 1, HEADER.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function orderExists(sheet, orderId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  // Order ID ada di kolom ke-2.
  var column = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
  for (var i = 0; i < column.length; i++) {
    if (String(column[i][0]) === orderId) return true;
  }
  return false;
}

function json(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}
