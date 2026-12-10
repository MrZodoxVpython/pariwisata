import { query } from './db.js';

/**
 * Columns the payment code writes, grouped by the migration that added them.
 *
 * A database that never ran a migration answers the related payments with a
 * 500 while the rest of the site looks healthy. Reporting the drift from
 * /api/health turns a silent production incident into one readable field.
 *
 * Keep this list in sync when a migration adds a payment column: the checkout
 * insert names every column below, so a missing one breaks that method only.
 */
const REQUIRED_COLUMNS = [
  // 020_doku_payments.sql — DOKU checkout + card detail.
  'provider',
  'doku_token_id',
  'card_masked',
  'doku_channel',
  // 022_nowpayments.sql — Bitcoin hosted invoice. Without these the Bitcoin
  // insert fails with "column np_invoice_id does not exist" (HTTP 500).
  'np_invoice_id',
  'np_invoice_url',
  'np_payment_id',
  'np_status',
  'np_pay_address',
  'np_pay_amount',
  'np_pay_currency',
];

/**
 * Returns { ready, missing } for the payment columns the code writes.
 * Never throws: a failed lookup reports `ready: null` so the health endpoint
 * keeps answering even when information_schema is unreachable.
 */
export async function paymentSchemaStatus() {
  try {
    const { rows } = await query(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'payments'`
    );
    const present = new Set(rows.map((row) => row.column_name));
    const missing = REQUIRED_COLUMNS.filter((column) => !present.has(column));
    return { ready: missing.length === 0, missing };
  } catch (error) {
    return { ready: null, missing: [], error: error.message };
  }
}
