-- ---------------------------------------------------------------------------
-- 020_doku_payments.sql — move the online gateway from Duitku to DOKU Checkout
--
--   1. payments.provider — which gateway created the row. Existing rows default
--      to 'duitku' so history keeps its original meaning; new rows are written
--      as 'doku' by server/routes/payments.js.
--   2. payments.doku_token_id — the DOKU Checkout token/session id, kept for
--      support tickets and reconciliation.
--   3. payments.card_masked — masked card number for Credit Card payments.
--   4. payments.doku_channel — the channel DOKU actually used (QRIS, VA bank,
--      CREDIT_CARD), reported by the notification or the status check.
--
-- merchant_order_id doubles as the DOKU invoice_number. The existing format
-- (CB-<base36>-<2 digits>) is well under DOKU's 30-character limit for orders
-- that include Credit Card.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate
-- ---------------------------------------------------------------------------

alter table public.payments
  add column if not exists provider text not null default 'duitku',
  add column if not exists doku_token_id text,
  add column if not exists card_masked text,
  add column if not exists doku_channel text;

-- webhook_logs.provider has no check constraint (013_payment_ops.sql), so DOKU
-- notifications can be stored with provider = 'doku' without a schema change.

create index if not exists payments_provider_idx
  on public.payments (provider, created_at desc);
