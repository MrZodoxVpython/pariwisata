import { query } from './db.js';
import { serializeBooking } from './serializers.js';
import { queueNotification, dispatchQueued } from './notifications.js';
import { enqueueSheetExport, dispatchSheetExports } from './sheets.js';

/**
 * Everything that must happen the moment a payment becomes paid:
 *   - tell the owner and the guest
 *   - mirror the order into the Google Sheet
 *
 * Shared by the Duitku callback, the admin recheck and the manual Bitcoin
 * "mark paid" action, so all three produce identical side effects.
 */
export async function notifyPaidBooking(payment) {
  if (!payment?.booking_id) return { queued: 0, sheet: false };

  const { rows } = await query('select * from public.booking_requests where id = $1', [payment.booking_id]);
  const booking = rows[0];
  if (!booking) return { queued: 0, sheet: false };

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

  const queued = [];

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

  // Guest copy: the confirmation the customer actually expects.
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

  // Send right away. A failure here is harmless: the rows stay queued and the
  // cron or the admin "Dispatch" button retries them.
  const ids = queued.filter(Boolean).map((row) => row.id);
  if (ids.length) {
    try {
      await dispatchQueued(ids.length, { ids });
    } catch (error) {
      console.error('Immediate notification dispatch failed:', error.message);
    }
  }

  // Queue first so a Sheets outage can never fail the payment confirmation.
  let sheetQueued = false;
  const sheetRow = await enqueueSheetExport({ ...payment, status: 'paid' }, booking);
  if (sheetRow?.id) {
    sheetQueued = true;
    try {
      await dispatchSheetExports(1, { ids: [sheetRow.id] });
    } catch (error) {
      console.error('Immediate sheet export failed:', error.message);
    }
  }

  return { queued: ids.length, sheet: sheetQueued };
}
