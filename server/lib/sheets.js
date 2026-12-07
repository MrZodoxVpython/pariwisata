import { query } from './db.js';

/**
 * Google Sheet export via an Apps Script Web App.
 *
 * The client owns the spreadsheet; we only POST rows to their Web App URL.
 * Apps Script `doPost(e)` cannot read HTTP headers, so the shared secret is
 * sent inside the JSON body instead.
 *
 * Env:
 *   SHEET_WEBHOOK_URL    — the Apps Script /exec URL
 *   SHEET_WEBHOOK_SECRET — must match SECRET in Code.gs
 */

const COLUMNS = [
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

export function sheetsConfigured() {
  return Boolean(process.env.SHEET_WEBHOOK_URL);
}

function dateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

function timestamp(value) {
  if (!value) return '';
  return new Date(value).toISOString();
}

/** Builds the row in the same order as the Sheet header. */
export function buildSheetRow(payment, booking) {
  return [
    timestamp(payment.created_at || new Date()),
    payment.merchant_order_id || '',
    booking?.name || '',
    booking?.email || '',
    booking?.whatsapp || '',
    booking?.tour_name || '',
    dateOnly(booking?.date),
    booking?.people ?? '',
    booking?.pickup_name || '',
    Number(payment.amount || 0),
    payment.payment_plan === 'deposit' ? '25% deposit' : 'full',
    payment.payment_method === 'qris' ? 'QRIS' : 'ATM Bersama',
    payment.status || '',
    timestamp(booking?.paid_at),
  ];
}

/**
 * Queues a paid payment for the spreadsheet. Idempotent: the unique index on
 * `payment_id` means a duplicate callback cannot create a second row.
 * Returns the queued row, or null when Sheets is not configured.
 */
export async function enqueueSheetExport(payment, booking) {
  if (!sheetsConfigured()) return null;
  try {
    const payload = {
      columns: COLUMNS,
      values: buildSheetRow(payment, booking),
    };
    const { rows } = await query(
      `insert into public.sheet_exports
         (payment_id, booking_id, merchant_order_id, payload)
       values ($1, $2, $3, $4::jsonb)
       on conflict (payment_id) do nothing
       returning *`,
      [payment.id, payment.booking_id, payment.merchant_order_id, JSON.stringify(payload)]
    );
    return rows[0] || null;
  } catch (error) {
    console.error('Could not queue sheet export:', error.message);
    return null;
  }
}

/**
 * Pushes queued rows to the Apps Script Web App. Each row is marked
 * sent/failed independently so one bad row cannot block the rest.
 * `ids` limits the run to specific rows (used right after a payment).
 */
export async function dispatchSheetExports(limit = 20, { ids = null } = {}) {
  const url = process.env.SHEET_WEBHOOK_URL;
  if (!url) return { processed: 0, sent: 0, failed: 0, skipped: 0 };

  const params = [];
  let filter = '';
  if (Array.isArray(ids) && ids.length) {
    params.push(ids);
    filter = `and id = any($${params.length}::bigint[])`;
  }
  params.push(limit);

  const { rows } = await query(
    `select * from public.sheet_exports
      where status = 'queued' and attempts < 3 ${filter}
      order by created_at
      limit $${params.length}`,
    params
  );

  let sent = 0;
  let failed = 0;

  for (const item of rows) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Apps Script cold starts are slow, but this runs inside the payment
        // callback — it must never hold the request open indefinitely.
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          secret: process.env.SHEET_WEBHOOK_SECRET || '',
          columns: item.payload?.columns || COLUMNS,
          values: item.payload?.values || [],
        }),
      });
      const raw = await response.text();
      if (!response.ok) {
        throw new Error(`Sheets webhook error (${response.status}): ${raw.slice(0, 200)}`);
      }

      // Apps Script always answers HTTP 200 — even for "Bad secret" or a
      // script exception. The real outcome is only in the JSON body, so a row
      // must never be marked `sent` without an explicit { ok: true }.
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new Error(
          `Sheets webhook returned non-JSON (check "Who has access: Anyone"): ${raw.slice(0, 160)}`
        );
      }
      if (body.ok !== true) {
        throw new Error(`Sheets rejected the row: ${body.error || 'unknown error'}`);
      }
      await query(
        `update public.sheet_exports
            set status = 'sent', sent_at = now(), attempts = attempts + 1, error = null
          where id = $1`,
        [item.id]
      );
      sent += 1;
    } catch (error) {
      await query(
        `update public.sheet_exports
            set status = case when attempts + 1 >= 3 then 'failed' else 'queued' end,
                attempts = attempts + 1,
                error = $2
          where id = $1`,
        [item.id, error.message]
      );
      failed += 1;
    }
  }

  return { processed: rows.length, sent, failed, skipped: 0 };
}
