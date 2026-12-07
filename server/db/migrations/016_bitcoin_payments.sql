-- Bitcoin payments.
--
-- Duitku does not expose a Bitcoin channel, so Bitcoin is settled outside the
-- gateway: we issue an invoice (address + exact BTC amount locked at a known
-- IDR rate) and an admin confirms it once the transfer is visible on-chain.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate

alter table public.payments
  add column if not exists bitcoin_address text,
  add column if not exists bitcoin_amount numeric(18, 8),
  add column if not exists bitcoin_rate bigint,
  add column if not exists btc_txid text;

-- Lookups by txid make it easy to spot a guest-submitted hash during
-- reconciliation.
create index if not exists payments_btc_txid_idx
  on public.payments (btc_txid)
  where btc_txid is not null;

-- The webhook log now also records Bitcoin invoice events (guest submitted a
-- txid, admin confirmed by hand). Keep the provider column free-form; it
-- already has no check constraint, so nothing to change here.
