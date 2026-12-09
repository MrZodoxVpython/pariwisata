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

/** Human-readable payment method for the Method column. */
export function paymentMethodLabel(method) {
  if (method === 'qris') return 'QRIS';
  if (method === 'atm_bersama') return 'Bank Transfer (Virtual Account)';
  if (method === 'card') return 'Visa / Credit Card';
  if (method === 'bitcoin') return 'Bitcoin';
  return method || '';
}

/** Host only — never leak query strings or ids into an admin-facing error. */
function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid URL';
  }
}

/**
 * Catches the wrong-URL mistakes before any network call, because each one
 * otherwise surfaces as a vague HTTP error:
 *   /projects/<id>/edit  → Apps Script editor page (where you edit code)
 *   docs.google.com/...  → the spreadsheet itself
 * Only a deployed Web App answers at script.google.com/macros/s/<id>/exec.
 */
function describeWrongUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return 'SHEET_WEBHOOK_URL is not a valid URL.';
  }

  const host = parsed.host;
  const path = parsed.pathname;

  if (host === 'docs.google.com') {
    return (
      'SHEET_WEBHOOK_URL points at the spreadsheet, not the Web App. ' +
      'Use the /exec URL from Apps Script → Deploy → Manage deployments.'
    );
  }
  if (host === 'script.google.com' && /\/projects\//.test(path)) {
    return (
      'SHEET_WEBHOOK_URL is the Apps Script editor link (/projects/.../edit). ' +
      'That page only edits code. Deploy it first (Deploy → New deployment → Web app), ' +
      'then copy the /exec URL from Deploy → Manage deployments.'
    );
  }
  if (host === 'script.google.com' && !/\/macros\/s\/[^/]+\/exec/.test(path)) {
    return (
      'SHEET_WEBHOOK_URL is a script.google.com URL but not a deployed Web App. ' +
      'It must end with /macros/s/<deployment-id>/exec.'
    );
  }
  return null;
}

/**
 * Google answers a broken Web App with an HTML page and HTTP 200, so the status
 * code says nothing. The page text is the only clue, and two are common:
 *   "Script function not found: doGet" → the deployed version has no code
 *   a Google sign-in page              → the deployment is not public
 */
function describeHtmlError(raw) {
  const text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

  if (/script function not found|fungsi skrip tidak ditemukan/i.test(text)) {
    return (
      'The deployed version has no doGet/doPost. Paste docs/google-apps-script/Code.gs ' +
      'into the script, then Deploy → Manage deployments → Edit → Version: New version.'
    );
  }
  if (/sign in|masuk|accounts\.google\.com/i.test(text)) {
    return (
      'Google served a sign-in page. Deploy as a Web App with "Execute as: Me" and ' +
      '"Who has access: Anyone".'
    );
  }
  return null;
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
    paymentMethodLabel(payment.payment_method),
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
 * Verifies the Web App end to end without writing a row.
 *
 * Apps Script validates the secret *before* the payload, so posting an empty
 * `values` array distinguishes the two failure modes cleanly:
 *   wrong secret  → { ok: false, error: 'Bad secret' }
 *   correct secret → { ok: false, error: 'Missing values' }  (nothing appended)
 *
 * Two other failures are called out by name because they look like generic
 * HTTP errors otherwise:
 *   HTTP 405      → the URL is a Docs/Sheets edit link, not a Web App /exec
 *   HTML body     → deployment is not public ("Who has access: Anyone")
 *
 * Obvious wrong URLs (editor page, spreadsheet link) are rejected before any
 * request is made — see describeWrongUrl().
 */
export async function testSheetConnection() {
  const url = process.env.SHEET_WEBHOOK_URL;
  if (!url) {
    return { ok: false, message: 'SHEET_WEBHOOK_URL is not set on the server.' };
  }
  if (!process.env.SHEET_WEBHOOK_SECRET) {
    return { ok: false, message: 'SHEET_WEBHOOK_SECRET is not set on the server.' };
  }

  const wrongUrl = describeWrongUrl(url);
  if (wrongUrl) {
    return { ok: false, message: wrongUrl, detail: `host: ${safeHost(url)}` };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        secret: process.env.SHEET_WEBHOOK_SECRET,
        values: [],
        // Asks Code.gs to open the spreadsheet and stop. Without this the check
        // cannot see a standalone script, and the first real payment is where
        // that failure would surface instead.
        dryRun: true,
      }),
    });
    const raw = await response.text();
    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html') || /^\s*<(?:!doctype|html)/i.test(raw);
    const host = safeHost(url);

    if (!response.ok) {
      // A Google Docs/Sheets edit link answers 405 to POST. Only the /exec
      // URL of a deployed Web App speaks to us.
      if (response.status === 405 || (isHtml && response.status === 404)) {
        return {
          ok: false,
          message:
            `The URL does not accept POST (HTTP ${response.status}). That is not a Web App ` +
            '/exec URL — copy the URL from Deploy → Manage deployments.',
          detail: `host: ${host}`,
        };
      }
      return {
        ok: false,
        message: `Web App answered HTTP ${response.status}.`,
        detail: `${host} · ${raw.slice(0, 200)}`,
      };
    }

    // A broken deployment still answers HTTP 200 with an HTML page, so the
    // status code proves nothing. The page text is the only real clue.
    if (isHtml) {
      const explained = describeHtmlError(raw);
      return {
        ok: false,
        message:
          explained ||
          'The URL returned an HTML page, not JSON. Deploy it as a Web App with ' +
            '"Execute as: Me" and "Who has access: Anyone", then use the /exec URL.',
        detail: `host: ${host}`,
      };
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        message: 'Web App did not return JSON — set "Who has access" to "Anyone" and redeploy.',
        detail: raw.slice(0, 200),
      };
    }

    if (body.error === 'Bad secret') {
      return {
        ok: false,
        message: 'Secret mismatch: SECRET in Code.gs differs from SHEET_WEBHOOK_SECRET.',
      };
    }

    // Current Code.gs answers the dry run by opening the spreadsheet and
    // stopping, so this proves the script can actually reach a Sheet — the one
    // failure ("Cannot read properties of null" on a standalone script) that a
    // secret-only check can never see.
    if (body.ok === true && body.dryRun === true) {
      return {
        ok: true,
        message:
          `Connected. Secret accepted and sheet "${body.sheet}" opened ` +
          `(${body.rows} row(s)); nothing was written.`,
        detail: `sheet: ${body.sheet}`,
      };
    }

    // An older Code.gs has no dryRun branch, so the empty payload falls through
    // to "Missing values". The secret is still proven, but the spreadsheet was
    // never opened — say so rather than implying a full check.
    if (body.error === 'Missing values') {
      return {
        ok: true,
        message:
          'Connected. Secret accepted; no row was written. Re-paste Code.gs and deploy ' +
          'a new version to also verify the spreadsheet opens.',
      };
    }
    if (body.ok === true) {
      return { ok: true, message: 'Connected.' };
    }
    return {
      ok: false,
      message: body.error || 'Unexpected answer from the Web App.',
      detail: raw.slice(0, 200),
    };
  } catch (error) {
    const timedOut = error.name === 'TimeoutError' || /abort|timeout/i.test(error.message);
    return {
      ok: false,
      message: timedOut
        ? 'Web App did not answer within 15s.'
        : `Could not reach the Web App: ${error.message}`,
    };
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
