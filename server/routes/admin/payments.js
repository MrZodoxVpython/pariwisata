import { Router } from 'express';
import { query } from '../../lib/db.js';
import { asyncHandler, httpError, cleanString } from '../../lib/http.js';
import { writeAudit } from '../../lib/audit.js';
import { checkTransaction, isDuitkuConfigured } from '../../lib/duitku.js';
import { expireStalePayments } from '../../lib/notifications.js';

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
 * POST /api/admin/payments/:id/recheck — ask Duitku for the authoritative
 * status. Useful when a callback never arrived and the payment looks stuck.
 */
router.post(
  '/:id/recheck',
  asyncHandler(async (req, res) => {
    if (!isDuitkuConfigured()) throw httpError(503, 'Duitku is not configured.');

    const { rows } = await query('select * from public.payments where id = $1', [req.params.id]);
    const payment = rows[0];
    if (!payment) throw httpError(404, 'Payment not found.');
    if (payment.status === 'paid') {
      return res.json({ success: true, payment: serializePayment(payment), changed: false });
    }

    const remote = await checkTransaction(payment.merchant_order_id);
    let changed = false;

    if (remote?.statusCode === '00' && payment.status !== 'paid') {
      await query(
        `update public.payments set status = 'paid', last_checked_at = now(), updated_at = now() where id = $1`,
        [payment.id]
      );
      await query(
        `update public.booking_requests
            set status = 'confirmed', paid_at = now(), updated_at = now()
          where id = $1 and status = 'pending'`,
        [payment.booking_id]
      );
      changed = true;
    } else if (remote?.statusCode === '02' && payment.status === 'pending') {
      await query(
        `update public.payments set status = 'expired', last_checked_at = now(), updated_at = now() where id = $1`,
        [payment.id]
      );
      changed = true;
    } else {
      await query('update public.payments set last_checked_at = now() where id = $1', [payment.id]);
    }

    await writeAudit(req, {
      action: 'recheck',
      entity: 'payment',
      entityId: payment.id,
      diff: { remoteStatus: remote?.statusCode ?? null, changed },
    });

    const fresh = await query('select * from public.payments where id = $1', [payment.id]);
    res.json({
      success: true,
      payment: serializePayment(fresh.rows[0]),
      remote: remote ? { statusCode: remote.statusCode, statusMessage: remote.statusMessage } : null,
      changed,
    });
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
