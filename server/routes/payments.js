import { Router } from 'express';
import { query, withTransaction } from '../lib/db.js';
import { asyncHandler, httpError, cleanString } from '../lib/http.js';
import { serializeBooking } from '../lib/serializers.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { queueNotification, dispatchQueued } from '../lib/notifications.js';
import { enqueueSheetExport, dispatchSheetExports } from '../lib/sheets.js';
import {
  PAYMENT_METHODS,
  createTransaction,
  checkTransaction,
  verifyCallback,
  isDuitkuConfigured,
  diagnoseCredentials,
  describeCredentialProblem,
  duitkuConfig,
  listPaymentChannels,
  paymentCodeFor,
} from '../lib/duitku.js';

const router = Router();

const ALLOWED_METHODS = Object.values(PAYMENT_METHODS);
const ALLOWED_PLANS = ['deposit', 'full'];

function baseUrl() {
  const raw =
    process.env.APP_BASE_URL ||
    process.env.SITE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '') ||
    'http://localhost:3001';
  return raw.replace(/\/$/, '');
}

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
    qrString: row.qr_string,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

async function loadPaymentByOrder(merchantOrderId) {
  const { rows } = await query(
    'select * from public.payments where merchant_order_id = $1 limit 1',
    [merchantOrderId]
  );
  return rows[0] || null;
}

/**
 * Records every Duitku callback, including rejected ones. Fire-and-forget:
 * a logging failure must never change the HTTP response Duitku receives.
 */
async function logWebhook(req, { outcome, reason = null, merchantOrderId = null, payload = {} }) {
  try {
    await query(
      `insert into public.webhook_logs (provider, merchant_order_id, outcome, reason, payload, ip)
       values ('duitku', $1, $2, $3, $4::jsonb, $5)`,
      [merchantOrderId, outcome, reason, JSON.stringify(payload), req.ip || null]
    );
  } catch (error) {
    console.error('Could not write webhook log:', error.message);
  }
}

/**
 * POST /api/payments — create a Duitku transaction for an existing booking.
 * Body: { bookingId, method: "qris" | "atm_bersama", plan: "deposit" | "full" }
 */
router.post(
  '/',
  rateLimit({ max: 10, windowMs: 10 * 60 * 1000 }),
  asyncHandler(async (req, res) => {
    if (!isDuitkuConfigured()) {
      throw httpError(503, 'Payment gateway is not configured yet.');
    }

    const bookingId = cleanString(req.body.bookingId, 64);
    const method = cleanString(req.body.method, 20);
    const plan = cleanString(req.body.plan, 10) || 'deposit';

    if (!bookingId) throw httpError(400, 'Validation failed', [{ field: 'bookingId', message: 'Booking is required' }]);
    if (!ALLOWED_METHODS.includes(method)) {
      throw httpError(400, 'Validation failed', [{ field: 'method', message: 'Unsupported payment method' }]);
    }
    if (!ALLOWED_PLANS.includes(plan)) {
      throw httpError(400, 'Validation failed', [{ field: 'plan', message: 'Unsupported payment plan' }]);
    }

    const { rows } = await query('select * from public.booking_requests where id = $1', [bookingId]);
    const booking = rows[0];
    if (!booking) throw httpError(404, 'Booking not found');
    if (booking.status === 'cancelled') throw httpError(400, 'This booking was cancelled.');

    const total = Number(booking.total);
    const amount = plan === 'deposit' ? Math.round((total * 0.25) / 1000) * 1000 : total;
    if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'Invalid booking amount.');

    // Never charge twice: if a payment for this booking already succeeded,
    // return it instead of creating a new Duitku transaction.
    const paid = await query(
      `select * from public.payments where booking_id = $1 and status = 'paid'
        order by created_at desc limit 1`,
      [booking.id]
    );
    if (paid.rows[0]) {
      return res.json({ success: true, alreadyPaid: true, payment: serializePayment(paid.rows[0]) });
    }

    // Reuse an open transaction for the same booking/plan/method instead of
    // stacking orders. A different method gets its own Duitku transaction.
    const existing = await query(
      `select * from public.payments
        where booking_id = $1 and payment_plan = $2 and payment_method = $3
          and status = 'pending' and created_at > now() - interval '30 minutes'
        order by created_at desc limit 1`,
      [booking.id, plan, method]
    );
    if (existing.rows[0]) {
      return res.json({ success: true, payment: serializePayment(existing.rows[0]) });
    }

    const merchantOrderId = `CB-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
    const productDetails = `Canyoning Bali — ${booking.tour_name} (${booking.date}, ${booking.people} guest(s), ${plan === 'deposit' ? '25% deposit' : 'full payment'})`;

    let transaction;
    try {
      transaction = await createTransaction({
        merchantOrderId,
        amount,
        method,
        productDetails,
        email: booking.email || '',
        phoneNumber: booking.whatsapp,
        customerName: booking.name,
        callbackUrl: `${baseUrl()}/api/payments/callback`,
        returnUrl: `${baseUrl()}/payment-result?order=${encodeURIComponent(merchantOrderId)}`,
        itemDetails: [
          {
            name: productDetails.slice(0, 255),
            price: amount,
            quantity: 1,
          },
        ],
      });
    } catch (error) {
      // A rejected signature means the merchant code and API key disagree.
      // Probe both hosts so the caller gets an actionable message instead of
      // the bare Duitku error.
      if (/signature/i.test(error.message || '')) {
        const diagnosis = await diagnoseCredentials();
        const { problem, fix } = describeCredentialProblem(diagnosis, duitkuConfig().mode);
        throw httpError(502, `Duitku rejected the request signature. ${problem} ${fix}`, diagnosis.results);
      }

      // "Payment channel not available" means the requested code (e.g. SQ) is
      // not enabled on this Duitku project. List the codes that are, so the
      // right one can be configured instead of guessed.
      if (/payment channel not available/i.test(error.message || '')) {
        let channels = [];
        try {
          channels = await listPaymentChannels();
        } catch {
          /* diagnosis is best effort */
        }
        const requested = paymentCodeFor(method);
        const active = channels.map((channel) => `${channel.code} (${channel.name})`).join(', ') || 'none enabled';
        throw httpError(
          502,
          `The "${requested}" payment channel is not enabled on this Duitku project. ` +
            `Active channels: ${active}. ` +
            `Enable it in the Duitku dashboard or set DUITKU_QRIS_METHOD / DUITKU_ATM_BERSAMA_METHOD to one of the active codes.`,
          channels
        );
      }

      throw error;
    }

    const inserted = await query(
      `insert into public.payments
        (booking_id, merchant_order_id, reference, payment_method, payment_plan, amount,
         status, payment_url, va_number, qr_string, expires_at)
       values ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9, now() + ($10 || ' minutes')::interval)
       returning *`,
      [
        booking.id,
        merchantOrderId,
        transaction.reference,
        method,
        plan,
        amount,
        transaction.paymentUrl,
        transaction.vaNumber,
        transaction.qrString,
        String(duitkuConfig().expiryMinutes || 60),
      ]
    );

    await query(
      `update public.booking_requests
         set payment_method = $1, payment_plan = $2, payment_amount = $3, merchant_order_id = $4,
             updated_at = now()
       where id = $5`,
      [method, plan, amount, merchantOrderId, booking.id]
    );

    res.status(201).json({ success: true, payment: serializePayment(inserted.rows[0]) });
  })
);

/**
 * POST /api/payments/callback — Duitku server-to-server notification.
 * Sent as x-www-form-urlencoded. Must answer 200 OK.
 */
router.post(
  '/callback',
  asyncHandler(async (req, res) => {
    const payload = { ...req.body };
    for (const key of Object.keys(payload)) {
      if (typeof payload[key] === 'string') payload[key] = payload[key].trim();
    }

    if (!verifyCallback(payload)) {
      console.error('Duitku callback rejected: bad signature');
      await logWebhook(req, {
        outcome: 'rejected',
        reason: 'bad signature',
        merchantOrderId: payload.merchantOrderId || null,
        payload,
      });
      return res.status(400).send('Bad Signature');
    }

    const payment = await loadPaymentByOrder(payload.merchantOrderId);
    if (!payment) {
      console.error('Duitku callback for unknown order:', payload.merchantOrderId);
      await logWebhook(req, {
        outcome: 'rejected',
        reason: 'unknown order',
        merchantOrderId: payload.merchantOrderId || null,
        payload,
      });
      return res.status(404).send('Unknown Order');
    }

    // Duitku callback resultCode: 00 = success, 01 = failed. Anything else is
    // treated as failed too, so a payment can never be marked paid by mistake.
    const resultCode = String(payload.resultCode || '');
    const paid = resultCode === '00';

    // The callback amount must match what we charged; a mismatch means the
    // notification is not for this transaction and must not confirm it.
    if (paid && Number(payload.amount) !== Number(payment.amount)) {
      console.error(
        `Duitku callback amount mismatch for ${payment.merchant_order_id}: got ${payload.amount}, expected ${payment.amount}`
      );
      await logWebhook(req, {
        outcome: 'rejected',
        reason: `amount mismatch (got ${payload.amount}, expected ${payment.amount})`,
        merchantOrderId: payment.merchant_order_id,
        payload,
      });
      return res.status(400).send('Amount Mismatch');
    }

    // A valid callback for a payment that is already final changes nothing.
    // Record it as a duplicate so repeated Duitku retries are visible in the
    // admin log without being mistaken for a second payment.
    const isDuplicate = payment.status === 'paid' && paid;

    const status = paid ? 'paid' : 'failed';

    await withTransaction(async (client) => {
      // A paid payment is final — a late or duplicate callback must never
      // downgrade it back to pending/failed, and must not overwrite the payload
      // that proves the payment succeeded.
      const nextStatus = payment.status === 'paid' ? 'paid' : status;
      const keepStoredPayload = payment.status === 'paid' && !paid;
      await client.query(
        `update public.payments
           set status = $1, reference = coalesce($2, reference),
               callback_payload = case when $5 then callback_payload else $3::jsonb end,
               updated_at = now()
         where id = $4`,
        [nextStatus, payload.reference || null, JSON.stringify(payload), payment.id, keepStoredPayload]
      );

      if (paid && payment.status !== 'paid') {
        await client.query(
          `update public.booking_requests
             set status = 'confirmed', paid_at = now(), updated_at = now()
           where id = $1 and status = 'pending'`,
          [payment.booking_id]
        );
      }
    });

    await logWebhook(req, {
      outcome: isDuplicate ? 'duplicate' : 'accepted',
      reason: isDuplicate ? 'payment was already paid' : null,
      merchantOrderId: payment.merchant_order_id,
      payload,
    });

    if (paid && payment.status !== 'paid') {
      const { rows } = await query('select * from public.booking_requests where id = $1', [payment.booking_id]);
      const booking = rows[0];
      const queued = [];
      if (booking) {
        const settings = await query(
          `select notify_email, notify_whatsapp,
                  notify_customer_email, notify_customer_whatsapp
             from public.site_settings where id = 1`
        );
        const config = settings.rows[0] || {};
        const serialized = serializeBooking(booking);
        const paymentInfo = {
          amount: Number(payment.amount),
          merchantOrderId: payment.merchant_order_id,
          plan: payment.payment_plan,
          method: payment.payment_method,
        };

        // Internal copy: tells the owner money arrived.
        if (config.notify_email) {
          queued.push(await queueNotification({
            channel: 'email',
            recipient: config.notify_email,
            template: 'booking_confirmed',
            payload: { booking: serialized },
          }));
        }
        if (config.notify_whatsapp) {
          queued.push(await queueNotification({
            channel: 'whatsapp',
            recipient: config.notify_whatsapp,
            template: 'booking_confirmed',
            payload: { booking: serialized },
          }));
        }

        // Guest copy: the confirmation the customer actually expects. Both
        // switches are on by default and can be turned off in site settings.
        if (config.notify_customer_email !== false && booking.email) {
          queued.push(await queueNotification({
            channel: 'email',
            recipient: booking.email,
            template: 'customer_payment_received',
            payload: { booking: serialized, payment: paymentInfo },
          }));
        }
        if (config.notify_customer_whatsapp !== false && booking.whatsapp) {
          queued.push(await queueNotification({
            channel: 'whatsapp',
            recipient: booking.whatsapp,
            template: 'customer_payment_received',
            payload: { booking: serialized, payment: paymentInfo },
          }));
        }

        // Send right away. The Vercel Hobby plan only allows a daily cron, so
        // waiting for it would delay the guest's confirmation by up to a day.
        // Failures here are harmless: the rows stay `queued` and the cron or
        // the admin "Dispatch" button retries them.
        const ids = queued.filter(Boolean).map((row) => row.id);
        if (ids.length) {
          try {
            await dispatchQueued(ids.length, { ids });
          } catch (error) {
            console.error('Immediate notification dispatch failed:', error.message);
          }
        }

        // Mirror the paid order into the client's Google Sheet. Queued first so
        // a Sheets outage can never fail the callback; a failed push stays
        // `queued` and the daily cron / admin "Resend" retries it.
        const sheetRow = await enqueueSheetExport({ ...payment, status: 'paid' }, booking);
        if (sheetRow?.id) {
          try {
            await dispatchSheetExports(1, { ids: [sheetRow.id] });
          } catch (error) {
            console.error('Immediate sheet export failed:', error.message);
          }
        }
      }
    }

    res.status(200).send('OK');
  })
);

/**
 * GET /api/payments/status/:orderId — poll from the payment-result page.
 * Double-checks with Duitku when the callback has not landed yet.
 */
router.get(
  '/status/:orderId',
  asyncHandler(async (req, res) => {
    const payment = await loadPaymentByOrder(cleanString(req.params.orderId, 64));
    if (!payment) throw httpError(404, 'Payment not found');

    let remote = null;
    // Duitku rate-limits transactionStatus and can block the merchant for about
    // an hour, so only ask Duitku when the last remote check is older than the
    // throttle window. The callback remains the primary source of truth.
    const lastChecked = payment.last_checked_at ? new Date(payment.last_checked_at).getTime() : 0;
    const throttleMs = 2 * 60 * 1000;
    const canCheckRemote = payment.status === 'pending' && isDuitkuConfigured() && Date.now() - lastChecked > throttleMs;

    if (canCheckRemote) {
      try {
        remote = await checkTransaction(payment.merchant_order_id);
        await query(
          `update public.payments set last_checked_at = now() where id = $1`,
          [payment.id]
        );
        if (remote?.statusCode === '00' && payment.status !== 'paid') {
          await query(
            `update public.payments set status = 'paid', updated_at = now() where id = $1`,
            [payment.id]
          );
          await query(
            `update public.booking_requests
               set status = 'confirmed', paid_at = now(), updated_at = now()
             where id = $1 and status = 'pending'`,
            [payment.booking_id]
          );
          payment.status = 'paid';
        } else if (remote?.statusCode === '02' && payment.status === 'pending') {
          await query(`update public.payments set status = 'failed', updated_at = now() where id = $1`, [payment.id]);
          payment.status = 'failed';
        }
      } catch (error) {
        console.error('Duitku status check failed:', error.message);
      }
    }

    res.json({
      success: true,
      payment: serializePayment(payment),
      remote: remote ? { statusCode: remote.statusCode, statusMessage: remote.statusMessage } : null,
    });
  })
);

export default router;
