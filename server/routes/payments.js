import { Router } from 'express';
import { query, withTransaction } from '../lib/db.js';
import { asyncHandler, httpError, cleanString } from '../lib/http.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { notifyPaidBooking } from '../lib/paymentConfirm.js';
import {
  PAYMENT_METHODS,
  createCheckout,
  checkTransaction,
  verifyNotification,
  isDokuConfigured,
  isChannelInactiveError,
  dokuConfig,
  parseExpiredDate,
} from '../lib/doku.js';
import {
  BITCOIN_METHOD,
  bitcoinConfig,
  isBitcoinConfigured,
  getBitcoinIdrRate,
  btcAmountFor,
  buildBitcoinUri,
} from '../lib/bitcoin.js';
import { paymentMethodAvailability } from '../lib/paymentMethods.js';

const router = Router();

const ALLOWED_METHODS = [...Object.values(PAYMENT_METHODS), BITCOIN_METHOD];
const ALLOWED_PLANS = ['deposit', 'full'];
const BITCOIN_TXID_RE = /^[0-9a-f]{64}$/i;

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
  const bitcoinAddress = row.bitcoin_address || null;
  const bitcoinAmount = row.bitcoin_amount != null ? Number(row.bitcoin_amount) : null;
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
    provider: row.provider || null,
    channel: row.doku_channel || null,
    cardMasked: row.card_masked || null,
    bitcoinAddress,
    bitcoinAmount,
    bitcoinRate: row.bitcoin_rate != null ? Number(row.bitcoin_rate) : null,
    btcTxid: row.btc_txid || null,
    // A ready-to-scan BIP21 link, so the guest's wallet app can fill in the
    // address and amount from one click or QR code.
    bitcoinUri:
      bitcoinAddress && bitcoinAmount
        ? buildBitcoinUri({
            address: bitcoinAddress,
            amount: bitcoinAmount,
            label: 'Canyoning Bali',
            message: row.merchant_order_id,
          })
        : null,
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
 * Records every payment notification, including rejected ones. Fire-and-forget:
 * a logging failure must never change the HTTP response the provider receives.
 */
async function logWebhook(
  req,
  { provider = 'doku', outcome, reason = null, merchantOrderId = null, payload = {} }
) {
  try {
    await query(
      `insert into public.webhook_logs (provider, merchant_order_id, outcome, reason, payload, ip)
       values ($1, $2, $3, $4, $5::jsonb, $6)`,
      [provider, merchantOrderId, outcome, reason, JSON.stringify(payload), req.ip || null]
    );
  } catch (error) {
    console.error('Could not write webhook log:', error.message);
  }
}

export function planAmount(booking, plan) {
  const total = Number(booking?.total);
  // pg returns bigint as a string, and a missing/blank total must never become
  // NaN: that would be sent to DOKU and rejected at insert time.
  if (!Number.isFinite(total) || total <= 0) return 0;
  return plan === 'deposit' ? Math.round((total * 0.25) / 1000) * 1000 : total;
}

/** Finds an existing paid payment for a booking, newest first. */
async function findPaidPayment(bookingId) {
  const { rows } = await query(
    `select * from public.payments where booking_id = $1 and status = 'paid'
      order by created_at desc limit 1`,
    [bookingId]
  );
  return rows[0] || null;
}

/** Reuses an open transaction for the same booking/plan/method. */
async function findPendingPayment(bookingId, plan, method) {
  const { rows } = await query(
    `select * from public.payments
      where booking_id = $1 and payment_plan = $2 and payment_method = $3
        and status = 'pending' and created_at > now() - interval '30 minutes'
      order by created_at desc limit 1`,
    [bookingId, plan, method]
  );
  return rows[0] || null;
}

/**
 * Creates a manual Bitcoin invoice for a booking.
 *
 * DOKU has no Bitcoin channel, so the order is settled outside the gateway:
 * the price is locked to an IDR/BTC rate and an admin confirms the payment once
 * the transaction is visible on-chain (or the guest submits the txid).
 */
async function createBitcoinPayment({ booking, plan, amount }) {
  if (!isBitcoinConfigured()) {
    throw httpError(503, 'Bitcoin payments are not configured yet.');
  }

  const { rate, source } = await getBitcoinIdrRate();
  if (!rate || rate <= 0) {
    throw httpError(503, 'Could not fetch a Bitcoin rate. Please try another method.');
  }

  const merchantOrderId = `CB-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
  const bitcoinAmount = btcAmountFor(amount, rate);
  if (!bitcoinAmount || bitcoinAmount <= 0) {
    throw httpError(400, 'Invalid booking amount.');
  }

  const inserted = await query(
    `insert into public.payments
      (booking_id, merchant_order_id, reference, payment_method, payment_plan, amount,
       status, bitcoin_address, bitcoin_amount, bitcoin_rate, expires_at)
     values ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9, now() + ($10 || ' minutes')::interval)
     returning *`,
    [
      booking.id,
      merchantOrderId,
      null,
      BITCOIN_METHOD,
      plan,
      amount,
      bitcoinConfig().address,
      bitcoinAmount,
      rate,
      String(bitcoinConfig().expiryMinutes || 60),
    ]
  );

  await query(
    `update public.booking_requests
       set payment_method = $1, payment_plan = $2, payment_amount = $3, merchant_order_id = $4,
           updated_at = now()
     where id = $5`,
    [BITCOIN_METHOD, plan, amount, merchantOrderId, booking.id]
  );

  return { payment: inserted.rows[0], rateSource: source };
}

/**
 * GET /api/payments/methods — which methods the booking form may offer.
 *
 * The guest form used to hardcode QRIS / VA / card / Bitcoin, so a channel that
 * DOKU had disabled was still offered and every attempt failed. Asking this
 * endpoint lets the form hide a method that cannot succeed.
 *
 * Public and cheap (one small settings row), but it must not be cached: an
 * admin flipping a switch should take effect on the next page load.
 */
router.get(
  '/methods',
  asyncHandler(async (req, res) => {
    const availability = await paymentMethodAvailability();
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...availability });
  })
);

/**
 * POST /api/payments — start a payment for an existing booking.
 * Body: { bookingId, method: "qris" | "atm_bersama" | "bitcoin", plan: "deposit" | "full" }
 */
router.post(
  '/',
  rateLimit({ max: 10, windowMs: 10 * 60 * 1000 }),
  asyncHandler(async (req, res) => {
    const bookingId = cleanString(req.body.bookingId, 64);
    const method = cleanString(req.body.method, 20);
    const plan = cleanString(req.body.plan, 10) || 'deposit';

    if (!bookingId) throw httpError(400, 'Validation failed', [{ field: 'bookingId', message: 'Booking is required' }]);
    if (!ALLOWED_METHODS.includes(method)) {
      throw httpError(400, 'Validation failed', [{ field: 'method', message: 'Unsupported payment method' }]);
    }

    // Refuse a method the admin switched off (or one whose gateway is not
    // configured) with the same 503 the gateway-disable path returns, so the
    // client handles both cases with one branch. This also blocks a stale tab
    // that still shows a method the site no longer offers.
    const availability = await paymentMethodAvailability();
    if (availability.methods[method] && !availability.methods[method].enabled) {
      const reason = availability.methods[method].reason;
      throw httpError(
        503,
        reason === 'gateway_not_configured'
          ? 'Metode pembayaran ini belum dikonfigurasi. Silakan pilih metode lain.'
          : 'Metode pembayaran ini sedang tidak tersedia. Silakan pilih metode lain.',
        [{ field: 'method', message: 'Metode pembayaran ini sedang tidak tersedia.' }],
        'PAYMENT_METHOD_UNAVAILABLE'
      );
    }
    if (!ALLOWED_PLANS.includes(plan)) {
      throw httpError(400, 'Validation failed', [{ field: 'plan', message: 'Unsupported payment plan' }]);
    }

    const { rows } = await query('select * from public.booking_requests where id = $1', [bookingId]);
    const booking = rows[0];
    if (!booking) throw httpError(404, 'Booking not found');
    if (booking.status === 'cancelled') throw httpError(400, 'This booking was cancelled.');

    const amount = planAmount(booking, plan);
    if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'Invalid booking amount.');

    // Never charge twice: if a payment for this booking already succeeded,
    // return it instead of creating a new transaction.
    const paid = await findPaidPayment(booking.id);
    if (paid) {
      return res.json({ success: true, alreadyPaid: true, payment: serializePayment(paid) });
    }

    const existing = await findPendingPayment(booking.id, plan, method);
    if (existing) {
      return res.json({ success: true, payment: serializePayment(existing) });
    }

    if (method === BITCOIN_METHOD) {
      const { payment } = await createBitcoinPayment({ booking, plan, amount });
      return res.status(201).json({ success: true, payment: serializePayment(payment) });
    }

    if (!isDokuConfigured()) {
      throw httpError(503, 'Payment gateway is not configured yet.');
    }

    const merchantOrderId = `CB-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
    // Plain ASCII hyphen: DOKU rejects an em dash with "Invalid character,
    // allowed only a-z A-Z 0-9 ...". toDokuText() also sanitises this, but the
    // source string should not rely on it.
    const productDetails = `Canyoning Bali - ${booking.tour_name} (${booking.date}, ${booking.people} guest(s), ${plan === 'deposit' ? '25% deposit' : 'full payment'})`;

    let checkout;
    try {
      checkout = await createCheckout({
        invoiceNumber: merchantOrderId,
        amount,
        method,
        itemName: productDetails,
        customer: {
          id: booking.id,
          name: booking.name,
          email: booking.email || '',
          phone: booking.whatsapp,
        },
        // "Back to merchant" button on the DOKU checkout page.
        returnUrl: `${baseUrl()}/payment-result?order=${encodeURIComponent(merchantOrderId)}`,
        // Explicit notification URL so delivery does not depend on the DOKU
        // Back Office setting.
        notificationUrl: `${baseUrl()}/api/payments/callback`,
      });
    } catch (error) {
      // Validation/config errors thrown by createCheckout itself (400/503) must
      // keep their own status instead of becoming a gateway failure.
      if (error.status && error.status < 500) throw error;

      // A channel that is disabled in the DOKU Back Office is not something the
      // guest caused or can fix. Log the real reason and answer with a message
      // that names the method and points at the alternatives, instead of
      // leaking "DOKU HTTP 400: PAYMENT CHANNEL IS INACTIVE" into the UI.
      if (isChannelInactiveError(error)) {
        console.error(
          `DOKU channel inactive for method "${method}": ${error.message}`
        );
        throw httpError(
          503,
          'Metode pembayaran ini sedang tidak tersedia. Silakan pilih metode lain.',
          [{ field: 'method', message: 'Metode pembayaran ini sedang tidak tersedia.' }],
          'PAYMENT_METHOD_UNAVAILABLE'
        );
      }

      // The client already built a message containing DOKU's HTTP status and
      // whatever detail the response carried (error_messages, message, or a
      // snippet of a non-JSON body). Reuse it instead of re-deriving the
      // detail from error.doku, which drops everything but two known keys.
      throw httpError(502, `DOKU rejected the payment request. ${error.message}`);
    }

    const expiresAt = parseExpiredDate(checkout.expiredDate);

    const inserted = await query(
      `insert into public.payments
        (booking_id, merchant_order_id, reference, payment_method, payment_plan, amount,
         status, payment_url, provider, doku_token_id, expires_at)
       values ($1,$2,$3,$4,$5,$6,'pending',$7,'doku',$8,
               coalesce($9::timestamptz, now() + ($10 || ' minutes')::interval))
       returning *`,
      [
        booking.id,
        merchantOrderId,
        checkout.tokenId,
        method,
        plan,
        amount,
        checkout.paymentUrl,
        checkout.tokenId,
        expiresAt ? expiresAt.toISOString() : null,
        String(dokuConfig().expiryMinutes || 60),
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
 * POST /api/payments/bitcoin/txid — the guest submits the on-chain transaction
 * hash so the team can confirm it faster. This never marks the payment paid on
 * its own; only an admin (or a verified settlement) can do that.
 */
router.post(
  '/bitcoin/txid',
  rateLimit({ max: 10, windowMs: 10 * 60 * 1000 }),
  asyncHandler(async (req, res) => {
    const orderId = cleanString(req.body.orderId, 64);
    const txid = cleanString(req.body.txid, 64);

    if (!orderId) throw httpError(400, 'Validation failed', [{ field: 'orderId', message: 'Order is required' }]);
    if (!BITCOIN_TXID_RE.test(txid)) {
      throw httpError(400, 'Validation failed', [
        { field: 'txid', message: 'Enter the 64-character Bitcoin transaction ID.' },
      ]);
    }

    const payment = await loadPaymentByOrder(orderId);
    if (!payment) throw httpError(404, 'Payment not found');
    if (payment.payment_method !== BITCOIN_METHOD) {
      throw httpError(400, 'This is not a Bitcoin payment.');
    }
    if (payment.status === 'paid') {
      return res.json({ success: true, payment: serializePayment(payment) });
    }

    const updated = await query(
      `update public.payments
          set btc_txid = $1, updated_at = now()
        where id = $2
        returning *`,
      [txid.toLowerCase(), payment.id]
    );

    await logWebhook(req, {
      provider: 'bitcoin',
      outcome: 'accepted',
      reason: 'guest submitted transaction id',
      merchantOrderId: payment.merchant_order_id,
      payload: { txid: txid.toLowerCase() },
    });

    res.json({ success: true, payment: serializePayment(updated.rows[0]) });
  })
);

/**
 * POST /api/payments/callback — DOKU HTTP notification.
 *
 * DOKU sends JSON and signs the exact bytes it sent, so verification uses
 * `req.rawBody` (captured in server/app.js) rather than the parsed object.
 * The signature target is the path of this endpoint.
 */
router.post(
  '/callback',
  asyncHandler(async (req, res) => {
    const payload = req.body && typeof req.body === 'object' ? req.body : {};
    const invoiceNumber = payload?.order?.invoice_number || null;

    if (!verifyNotification({ headers: req.headers, rawBody: req.rawBody, path: '/api/payments/callback' })) {
      console.error('DOKU callback rejected: bad signature');
      await logWebhook(req, {
        outcome: 'rejected',
        reason: 'bad signature',
        merchantOrderId: invoiceNumber,
        payload,
      });
      return res.status(400).send('Bad Signature');
    }

    const payment = invoiceNumber ? await loadPaymentByOrder(invoiceNumber) : null;
    if (!payment) {
      console.error('DOKU callback for unknown order:', invoiceNumber);
      await logWebhook(req, {
        outcome: 'rejected',
        reason: 'unknown order',
        merchantOrderId: invoiceNumber,
        payload,
      });
      return res.status(404).send('Unknown Order');
    }

    // DOKU reports the authoritative state in transaction.status:
    // SUCCESS / PENDING / FAILED / EXPIRED / REFUNDED / TIMEOUT / REDIRECT.
    // Only SUCCESS confirms money; everything else is treated as not paid.
    const remoteStatus = String(payload?.transaction?.status || '').toUpperCase();
    const paid = remoteStatus === 'SUCCESS';
    const expired = remoteStatus === 'EXPIRED' || remoteStatus === 'TIMEOUT';

    // The notification amount must match what we charged; a mismatch means the
    // notification is not for this transaction and must not confirm it.
    const notifiedAmount = payload?.order?.amount != null ? Number(payload.order.amount) : null;
    if (paid && notifiedAmount != null && notifiedAmount !== Number(payment.amount)) {
      console.error(
        `DOKU callback amount mismatch for ${payment.merchant_order_id}: got ${notifiedAmount}, expected ${payment.amount}`
      );
      await logWebhook(req, {
        outcome: 'rejected',
        reason: `amount mismatch (got ${notifiedAmount}, expected ${payment.amount})`,
        merchantOrderId: payment.merchant_order_id,
        payload,
      });
      return res.status(400).send('Amount Mismatch');
    }

    // A valid callback for a payment that is already final changes nothing.
    // Record it as a duplicate so repeated DOKU retries are visible in the
    // admin log without being mistaken for a second payment.
    const isDuplicate = payment.status === 'paid' && paid;

    const status = paid ? 'paid' : expired ? 'expired' : 'failed';
    const cardMasked = payload?.card_payment?.masked_card_number || null;
    const channel = payload?.channel?.id || null;

    await withTransaction(async (client) => {
      // A paid payment is final — a late or duplicate callback must never
      // downgrade it back to pending/failed, and must not overwrite the payload
      // that proves the payment succeeded.
      const nextStatus = payment.status === 'paid' ? 'paid' : status;
      const keepStoredPayload = payment.status === 'paid' && !paid;
      await client.query(
        `update public.payments
           set status = $1,
               doku_channel = coalesce($2, doku_channel),
               card_masked = coalesce($3, card_masked),
               callback_payload = case when $6 then callback_payload else $4::jsonb end,
               updated_at = now()
         where id = $5`,
        [nextStatus, channel, cardMasked, JSON.stringify(payload), payment.id, keepStoredPayload]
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
      // Same side effects as an admin recheck or a manual Bitcoin confirmation:
      // owner + guest notifications and the Google Sheet mirror.
      try {
        await notifyPaidBooking({ ...payment, status: 'paid' });
      } catch (error) {
        console.error('Post-payment notifications failed:', error.message);
      }
    }

    res.status(200).send('OK');
  })
);

/**
 * GET /api/payments/status/:orderId — poll from the payment-result page.
 * Double-checks with DOKU when the callback has not landed yet.
 */
router.get(
  '/status/:orderId',
  rateLimit({ max: 60, windowMs: 10 * 60 * 1000 }),
  asyncHandler(async (req, res) => {
    const payment = await loadPaymentByOrder(cleanString(req.params.orderId, 64));
    if (!payment) throw httpError(404, 'Payment not found');

    let remote = null;
    // Bitcoin is settled outside DOKU; there is no remote status to ask for.
    const isGatewayPayment = Object.values(PAYMENT_METHODS).includes(payment.payment_method);

    // DOKU asks us to wait at least 60 seconds after a payment before asking
    // for the status, and the callback remains the primary source of truth, so
    // only poll when the last remote check is older than the throttle window.
    const lastChecked = payment.last_checked_at ? new Date(payment.last_checked_at).getTime() : 0;
    const throttleMs = 2 * 60 * 1000;
    const canCheckRemote =
      payment.status === 'pending' &&
      isGatewayPayment &&
      isDokuConfigured() &&
      Date.now() - lastChecked > throttleMs;

    if (canCheckRemote) {
      try {
        remote = await checkTransaction(payment.merchant_order_id);
        await query(
          `update public.payments set last_checked_at = now() where id = $1`,
          [payment.id]
        );

        const remoteStatus = String(remote?.status || '').toUpperCase();
        if (remoteStatus === 'SUCCESS' && payment.status !== 'paid') {
          await query(
            `update public.payments
                set status = 'paid',
                    doku_channel = coalesce($2, doku_channel),
                    card_masked = coalesce($3, card_masked),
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
          payment.status = 'paid';

          // A status poll can be the moment we learn the money arrived, so run
          // the same side effects as the callback and the admin recheck.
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
          await query(`update public.payments set status = $1, updated_at = now() where id = $2`, [
            nextStatus,
            payment.id,
          ]);
          payment.status = nextStatus;
        }
      } catch (error) {
        console.error('DOKU status check failed:', error.message);
      }
    }

    res.json({
      success: true,
      payment: serializePayment(payment),
      remote: remote ? { status: remote.status, channel: remote.channel } : null,
    });
  })
);

export default router;
