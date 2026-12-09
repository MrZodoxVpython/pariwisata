import { query } from './db.js';

/**
 * Columns added by db/migrations/020_doku_payments.sql.
 *
 * The DOKU checkout insert names `provider` and `doku_token_id`, so a database
 * that never ran that migration answers every gateway payment with a 500 while
 * the rest of the site looks healthy. Reporting the drift from /api/health
 * turns a silent production incident into one readable field.
 */
const REQUIRED_COLUMNS = ['provider', 'doku_token_id', 'card_masked', 'doku_channel'];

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
