import { Router } from 'express';
import { query } from '../../lib/db.js';
import { asyncHandler, httpError, cleanString } from '../../lib/http.js';
import { writeAudit } from '../../lib/audit.js';
import { checkTransaction, isDokuConfigured, probeCredentials } from '../../lib/doku.js';
import { BITCOIN_METHOD } from '../../lib/bitcoin.js';
import { isNowPaymentsConfigured, getPaymentStatus, mapStatus } from '../../lib/nowpayments.js';
import { notifyPaidBooking } from '../../lib/paymentConfirm.js';
import { expireStalePayments } from '../../lib/notifications.js';
import {
  sheetsConfigured,
  dispatchSheetExports,
  testSheetConnection,
} from '../../lib/sheets.js';

const router = Router();

const STATUSES = ['pending', 'paid', 'failed', 'expired', 'cancelled'];

function serializePayment(row) {
  if (!row) return null;
  return {
    id: row.id,
    bookingId: row.booking_id,
    merchantOrderId: row.merchant_order_id,
    reference: row.reference,
    paymentMethod: row.payment_method,
    paymentPlan: row.payment_plan,
    amount: Number(row.amount),
    status: row.status,
    paymentUrl: row.payment_url,
    vaNumber: row.va_number,
    // Raw QRIS payload. Not rendered as an image, but it is the only way to
    // tell which issuer a sandbox QR belongs to (e.g. ID.CO.SHOPEE.WWW).
    qrString: row.qr_string,
    // Which gateway created the row ('duitku' for legacy, 'doku' for new ones),
    // the channel DOKU actually used, and the masked card for Credit Card.
    provider: row.provider || null,
    channel: row.doku_channel || null,
    cardMasked: row.card_masked || null,
    // Manual Bitcoin invoice: the address and the BTC amount locked at the
    // quoted rate, plus the txid the guest submitted (if any).
    bitcoinAddress: row.bitcoin_address || null,
    bitcoinAmount: row.bitcoin_amount != null ? Number(row.bitcoin_amount) : null,
    bitcoinRate: row.bitcoin_rate != null ? Number(row.bitcoin_rate) : null,
    btcTxid: row.btc_txid || null,
    // NOWPayments invoice state: the hosted page, the upstream payment id used
    // for status polls, and the last raw gateway status.
    npInvoiceId: row.np_invoice_id || null,
    npInvoiceUrl: row.np_invoice_url || null,
    npPaymentId: row.np_payment_id || null,
    npStatus: row.np_status || null,
    npPayAddress: row.np_pay_address || null,
    npPayAmount: row.np_pay_amount != null ? Number(row.np_pay_amount) : null,
    npPayCurrency: row.np_pay_currency || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    lastCheckedAt: row.last_checked_at,
    // Booking context, joined in for the list view.
    bookingName: row.booking_name ?? undefined,
    bookingTour: row.booking_tour ?? undefined,
    bookingDate: row.booking_date ?? undefined,
    bookingStatus: row.booking_status ?? undefined,
  };
}

/** GET /api/admin/payments — payment list with filters and totals. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = cleanString(req.query.status, 20);
    const term = cleanString(req.query.q, 120);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 40));

    const clauses = [];
    const params = [];
    if (STATUSES.includes(status)) {
      params.push(status);
      clauses.push(`p.status = $${params.length}`);
    }
    if (term) {
      params.push(`%${term}%`);
      clauses.push(
        `(p.merchant_order_id ilike $${params.length}
          or p.reference ilike $${params.length}
          or b.name ilike $${params.length}
          or b.tour_name ilike $${params.length})`
      );
    }
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';

    const [count, data, totals] = await Promise.all([
      query(
        `select count(*)::int as count
           from public.payments p
           join public.booking_requests b on b.id = p.booking_id
           ${where}`,
        params
      ),
      query(
        `select p.*, b.name as booking_name, b.tour_name as booking_tour,
                b.date as booking_date, b.status as booking_status
           from public.payments p
           join public.booking_requests b on b.id = p.booking_id
           ${where}
          order by p.created_at desc
          limit $${params.length + 1} offset $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
      ),
      query(
        `select
           coalesce(sum(case when p.status = 'paid' then p.amount else 0 end), 0)::bigint as paid_total,
           count(*) filter (where p.status = 'paid')::int as paid_count,
           count(*) filter (where p.status = 'pending')::int as pending_count,
           count(*) filter (where p.status = 'expired')::int as expired_count,
           count(*) filter (where p.status = 'failed')::int as failed_count
         from public.payments p
         join public.booking_requests b on b.id = p.booking_id
         ${where}`,
        params
      ),
    ]);

    res.json({
      success: true,
      payments: data.rows.map(serializePayment),
      total: count.rows[0].count,
      page,
      limit,
      totals: {
        paidTotal: Number(totals.rows[0].paid_total),
        paidCount: totals.rows[0].paid_count,
        pendingCount: totals.rows[0].pending_count,
        expiredCount: totals.rows[0].expired_count,
        failedCount: totals.rows[0].failed_count,
      },
    });
  })
);

/** GET /api/admin/payments/webhooks — recent callback log, newest first. */
router.get(
  '/webhooks',
  asyncHandler(async (req, res) => {
    const outcome = cleanString(req.query.outcome, 20);
    const term = cleanString(req.query.q, 120);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));

    const clauses = [];
    const params = [];
    if (['accepted', 'rejected', 'duplicate'].includes(outcome)) {
      params.push(outcome);
      clauses.push(`outcome = $${params.length}`);
    }
    if (term) {
      params.push(`%${term}%`);
      clauses.push(`coalesce(merchant_order_id, '') ilike $${params.length}`);
    }
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';

    const [count, data] = await Promise.all([
      query(`select count(*)::int as count from public.webhook_logs ${where}`, params),
      query(
        `select id, provider, merchant_order_id, outcome, reason, ip, created_at, payload
           from public.webhook_logs ${where}
          order by created_at desc
          limit $${params.length + 1} offset $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
      ),
    ]);

    res.json({
      success: true,
      webhooks: data.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        merchantOrderId: row.merchant_order_id,
        outcome: row.outcome,
        reason: row.reason,
        ip: row.ip,
        createdAt: row.created_at,
        payload: row.payload,
      })),
      total: count.rows[0].count,
      page,
      limit,
    });
  })
);

/** GET /api/admin/payments/sheet-exports — Google Sheet export queue. */
router.get(
  '/sheet-exports',
  asyncHandler(async (req, res) => {
    const status = cleanString(req.query.status, 20);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));

    const params = [];
    let where = '';
    if (['queued', 'sent', 'failed', 'skipped'].includes(status)) {
      params.push(status);
      where = 'where status = $1';
    }

    const [count, data] = await Promise.all([
      query(`select count(*)::int as count from public.sheet_exports ${where}`, params),
      query(
        `select * from public.sheet_exports ${where}
          order by created_at desc
          limit $${params.length + 1} offset $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
      ),
    ]);

    res.json({
      success: true,
      configured: sheetsConfigured(),
      exports: data.rows.map((row) => ({
        id: row.id,
        paymentId: row.payment_id,
        merchantOrderId: row.merchant_order_id,
        status: row.status,
        attempts: row.attempts,
        error: row.error,
        createdAt: row.created_at,
        sentAt: row.sent_at,
        values: row.payload?.values || [],
      })),
      total: count.rows[0].count,
      page,
      limit,
    });
  })
);

/** POST /api/admin/payments/sheet-exports/:id/resend — requeue one row. */
router.post(
  '/sheet-exports/:id/resend',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `update public.sheet_exports
          set status = 'queued', attempts = 0, error = null
        where id = $1 returning *`,
      [req.params.id]
    );
    if (!rows[0]) throw httpError(404, 'Sheet export not found.');

    let result = { processed: 0, sent: 0, failed: 0 };
    try {
      result = await dispatchSheetExports(1, { ids: [rows[0].id] });
    } catch (error) {
      console.error('Sheet resend failed:', error.message);
    }

    await writeAudit(req, {
      action: 'sheet_resend',
      entity: 'sheet_export',
      entityId: rows[0].id,
      diff: result,
    });

    const fresh = await query('select * from public.sheet_exports where id = $1', [rows[0].id]);
    res.json({
      success: true,
      export: {
        id: fresh.rows[0].id,
        status: fresh.rows[0].status,
        attempts: fresh.rows[0].attempts,
        error: fresh.rows[0].error,
      },
      result,
    });
  })
);

/** POST /api/admin/payments/sheet-exports/dispatch — flush the whole queue. */
router.post(
  '/sheet-exports/dispatch',
  asyncHandler(async (req, res) => {
    const result = await dispatchSheetExports(50);
    await writeAudit(req, { action: 'sheet_dispatch', entity: 'sheet_export', diff: result });
    res.json({ success: true, ...result });
  })
);

/**
 * POST /api/admin/payments/sheet-exports/test — verify the Apps Script Web
 * App and the shared secret without appending a row to the client's sheet.
 */
router.post(
  '/sheet-exports/test',
  asyncHandler(async (req, res) => {
    const result = await testSheetConnection();
    await writeAudit(req, {
      action: 'sheet_test',
      entity: 'sheet_export',
      diff: { ok: result.ok },
    });
    res.json({ success: true, ...result });
  })
);

/**
 * GET /api/admin/payments/doku-probe — verify the DOKU credentials of THIS
 * deployment without creating a transaction. Read-only: a status lookup never
 * creates an order, so it is safe to run against production.
 */
router.get(
  '/doku-probe',
  asyncHandler(async (req, res) => {
    if (!isDokuConfigured()) {
      throw httpError(503, 'DOKU is not configured.');
    }
    const result = await probeCredentials();
    res.json({ success: true, probe: result });
  })
);

/** GET /api/admin/payments/:id — single payment detail. */
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `select p.*, b.name as booking_name, b.tour_name as booking_tour,
              b.date as booking_date, b.status as booking_status
         from public.payments p
         join public.booking_requests b on b.id = p.booking_id
        where p.id = $1`,
      [req.params.id]
    );
    if (!rows[0]) throw httpError(404, 'Payment not found.');

    const webhooks = await query(
      `select id, outcome, reason, created_at
         from public.webhook_logs
        where merchant_order_id = $1
        order by created_at desc
        limit 20`,
      [rows[0].merchant_order_id]
    );

    res.json({
      success: true,
      payment: serializePayment(rows[0]),
      callbackPayload: rows[0].callback_payload,
      webhooks: webhooks.rows,
    });
  })
);

/**
 * POST /api/admin/payments/:id/recheck — ask DOKU for the authoritative
 * status. Useful when a callback never arrived and the payment looks stuck.
 */
router.post(
  '/:id/recheck',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.payments where id = $1', [req.params.id]);
    const payment = rows[0];
    if (!payment) throw httpError(404, 'Payment not found.');
    if (payment.status === 'paid') {
      return res.json({ success: true, payment: serializePayment(payment), changed: false });
    }

    // Bitcoin settles through NOWPayments now, so a stuck invoice can be
    // rechecked there instead of being refused. The IPN callback remains the
    // primary source of truth; this is the manual "nothing arrived yet" button.
    if (payment.payment_method === BITCOIN_METHOD) {
      if (!isNowPaymentsConfigured()) throw httpError(503, 'NOWPayments is not configured.');
      if (!payment.np_payment_id) {
        throw httpError(400, 'This invoice has no NOWPayments payment id yet. Wait for the first callback.');
      }

      const npRemote = await getPaymentStatus(payment.np_payment_id);
      const npStatus = String(npRemote?.payment_status || '').toLowerCase();
      const mapped = mapStatus(npStatus);
      let npChanged = false;

      if (mapped === 'paid' && payment.status !== 'paid') {
        await query(
          `update public.payments
              set status = 'paid', np_status = $2, last_checked_at = now(), updated_at = now()
            where id = $1`,
          [payment.id, npStatus || null]
        );
        await query(
          `update public.booking_requests
              set status = 'confirmed', paid_at = now(), updated_at = now()
            where id = $1 and status = 'pending'`,
          [payment.booking_id]
        );
        npChanged = true;
        try {
          await notifyPaidBooking({ ...payment, status: 'paid' });
        } catch (error) {
          console.error('Post-payment notifications failed:', error.message);
        }
      } else if ((mapped === 'failed' || mapped === 'expired') && payment.status === 'pending') {
        await query(
          `update public.payments set status = $2, np_status = $3, last_checked_at = now(), updated_at = now() where id = $1`,
          [payment.id, mapped, npStatus || null]
        );
        npChanged = true;
      } else {
        await query(
          `update public.payments set np_status = $2, last_checked_at = now(), updated_at = now() where id = $1`,
          [payment.id, npStatus || null]
        );
      }

      await writeAudit(req, {
        action: 'recheck',
        entity: 'payment',
        entityId: payment.id,
        diff: { provider: 'nowpayments', remoteStatus: npStatus || null, changed: npChanged },
      });

      const npFresh = await query('select * from public.payments where id = $1', [payment.id]);
      return res.json({
        success: true,
        payment: serializePayment(npFresh.rows[0]),
        remote: { status: npStatus || null, channel: null },
        changed: npChanged,
      });
    }

    if (!isDokuConfigured()) throw httpError(503, 'DOKU is not configured.');

    const remote = await checkTransaction(payment.merchant_order_id);
    const remoteStatus = String(remote?.status || '').toUpperCase();
    let changed = false;

    if (remoteStatus === 'SUCCESS' && payment.status !== 'paid') {
      await query(
        `update public.payments
            set status = 'paid',
                doku_channel = coalesce($2, doku_channel),
                card_masked = coalesce($3, card_masked),
                last_checked_at = now(),
                updated_at = now()
          where id = $1`,
        [payment.id, remote.channel || null, remote.cardMasked || null]
      );
      await query(
        `update public.booking_requests
            set status = 'confirmed', paid_at = now(), updated_at = now()
          where id = $1 and status = 'pending'`,
        [payment.booking_id]
      );
      changed = true;

      // A manual recheck can be the moment we learn the money arrived, so it
      // must produce the same side effects as the callback: owner + guest
      // notifications and the Google Sheet mirror.
      try {
        await notifyPaidBooking({ ...payment, status: 'paid' });
      } catch (error) {
        console.error('Post-payment notifications failed:', error.message);
      }
    } else if (
      (remoteStatus === 'FAILED' || remoteStatus === 'EXPIRED' || remoteStatus === 'TIMEOUT') &&
      payment.status === 'pending'
    ) {
      const nextStatus = remoteStatus === 'FAILED' ? 'failed' : 'expired';
      await query(
        `update public.payments set status = $1, last_checked_at = now(), updated_at = now() where id = $2`,
        [nextStatus, payment.id]
      );
      changed = true;
    } else {
      await query('update public.payments set last_checked_at = now() where id = $1', [payment.id]);
    }

    await writeAudit(req, {
      action: 'recheck',
      entity: 'payment',
      entityId: payment.id,
      diff: { remoteStatus: remote?.status ?? null, changed },
    });

    const fresh = await query('select * from public.payments where id = $1', [payment.id]);
    res.json({
      success: true,
      payment: serializePayment(fresh.rows[0]),
      remote: remote ? { status: remote.status, channel: remote.channel } : null,
      changed,
    });
  })
);

/**
 * POST /api/admin/payments/:id/mark-paid — confirm a manual Bitcoin payment.
 *
 * Bitcoin is settled outside any gateway, so this is the only way an invoice
 * becomes paid. Guarded so it can never be used to fake a DOKU payment: only
 * `bitcoin` rows are accepted, and a paid row is left untouched.
 */
router.post(
  '/:id/mark-paid',
  asyncHandler(async (req, res) => {
    const { rows } = await query('select * from public.payments where id = $1', [req.params.id]);
    const payment = rows[0];
    if (!payment) throw httpError(404, 'Payment not found.');
    if (payment.payment_method !== BITCOIN_METHOD) {
      throw httpError(400, 'Only manual Bitcoin payments can be confirmed this way.');
    }
    if (payment.status === 'paid') {
      return res.json({ success: true, payment: serializePayment(payment), changed: false });
    }

    const txid = cleanString(req.body?.txid, 64);
    if (txid && !/^[0-9a-f]{64}$/i.test(txid)) {
      throw httpError(400, 'Enter the 64-character Bitcoin transaction ID.');
    }

    await query(
      `update public.payments
          set status = 'paid',
              btc_txid = coalesce($1, btc_txid),
              updated_at = now()
        where id = $2`,
      [txid ? txid.toLowerCase() : null, payment.id]
    );
    await query(
      `update public.booking_requests
          set status = 'confirmed', paid_at = now(), updated_at = now()
        where id = $1 and status = 'pending'`,
      [payment.booking_id]
    );

    const fresh = await query('select * from public.payments where id = $1', [payment.id]);

    // Same side effects as the DOKU callback: owner + guest notifications and
    // the Google Sheet mirror.
    try {
      await notifyPaidBooking({ ...fresh.rows[0], status: 'paid' });
    } catch (error) {
      console.error('Post-payment notifications failed:', error.message);
    }

    await writeAudit(req, {
      action: 'mark_paid',
      entity: 'payment',
      entityId: payment.id,
      diff: { method: payment.payment_method, txid: txid || null },
    });

    res.json({ success: true, payment: serializePayment(fresh.rows[0]), changed: true });
  })
);

/** POST /api/admin/payments/expire-stale — run the expiry sweep on demand. */
router.post(
  '/expire-stale',
  asyncHandler(async (req, res) => {
    const result = await expireStalePayments();
    await writeAudit(req, { action: 'expire', entity: 'payment', diff: result });
    res.json({ success: true, ...result });
  })
);

export default router;
