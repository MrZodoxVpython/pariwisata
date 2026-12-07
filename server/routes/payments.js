import { Router } from 'express';
import { query, withTransaction } from '../lib/db.js';
import { asyncHandler, httpError, cleanString } from '../lib/http.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { notifyPaidBooking } from '../lib/paymentConfirm.js';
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
import {
  BITCOIN_METHOD,
  bitcoinConfig,
  isBitcoinConfigured,
  getBitcoinIdrRate,
  btcAmountFor,
  buildBitcoinUri,
} from '../lib/bitcoin.js';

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
  { provider = 'duitku', outcome, reason = null, merchantOrderId = null, payload = {} }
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

function planAmount(booking, plan) {
  const total = Number(booking.total);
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
 * Duitku has no Bitcoin channel, so the order is settled outside the gateway:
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

    if (!isDuitkuConfigured()) {
      throw httpError(503, 'Payment gateway is not configured yet.');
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
 * Double-checks with Duitku when the callback has not landed yet.
 */
router.get(
  '/status/:orderId',
  asyncHandler(async (req, res) => {
    const payment = await loadPaymentByOrder(cleanString(req.params.orderId, 64));
    if (!payment) throw httpError(404, 'Payment not found');

    let remote = null;
    // Bitcoin is settled outside Duitku; there is no remote status to ask for.
    const isGatewayPayment = Object.values(PAYMENT_METHODS).includes(payment.payment_method);

    // Duitku rate-limits transactionStatus and can block the merchant for about
    // an hour, so only ask Duitku when the last remote check is older than the
    // throttle window. The callback remains the primary source of truth.
    const lastChecked = payment.last_checked_at ? new Date(payment.last_checked_at).getTime() : 0;
    const throttleMs = 2 * 60 * 1000;
    const canCheckRemote =
      payment.status === 'pending' &&
      isGatewayPayment &&
      isDuitkuConfigured() &&
      Date.now() - lastChecked > throttleMs;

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

          // A status poll can be the moment we learn the money arrived, so run
          // the same side effects as the callback and the admin recheck.
          try {
            await notifyPaidBooking({ ...payment, status: 'paid' });
          } catch (error) {
            console.error('Post-payment notifications failed:', error.message);
          }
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
