-- ---------------------------------------------------------------------------
-- 022_nowpayments.sql — Bitcoin settlement moves to a NOWPayments invoice
--
-- Bitcoin used to be a manual invoice (server/lib/bitcoin.js): a fixed address
-- from BITCOIN_ADDRESS plus an admin "Mark paid". Bitcoin is now settled
-- through a NOWPayments hosted invoice, so a row must remember the invoice and
-- the upstream payment it maps to.
--
--   1. np_invoice_id   — id returned by POST /v1/invoice
--   2. np_invoice_url  — hosted checkout page the guest is sent to
--   3. np_payment_id   — id from the first IPN callback, used for status polls
--   4. np_status       — last raw NOWPayments status (waiting/finished/...)
--   5. np_pay_address  — BTC address NOWPayments assigned to this invoice
--   6. np_pay_amount   — exact BTC amount NOWPayments asked for
--   7. np_pay_currency — the crypto ticker (btc)
--
-- The legacy bitcoin_* columns are intentionally kept: historical rows still
-- render from them and the manual "Mark paid" path stays available as an
-- override, so dropping them would lose data for no gain.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate
-- ---------------------------------------------------------------------------

alter table public.payments
  add column if not exists np_invoice_id text,
  add column if not exists np_invoice_url text,
  add column if not exists np_payment_id text,
  add column if not exists np_status text,
  add column if not exists np_pay_address text,
  add column if not exists np_pay_amount numeric(18, 8),
  add column if not exists np_pay_currency text;

-- Status polls and IPN lookups both go through np_payment_id. Unique so a
-- duplicated callback can never attach one upstream payment to two rows.
create unique index if not exists payments_np_payment_id_idx
  on public.payments (np_payment_id)
  where np_payment_id is not null;

-- Invoice lookups (the success/cancel redirect carries the invoice id).
create index if not exists payments_np_invoice_id_idx
  on public.payments (np_invoice_id)
  where np_invoice_id is not null;
