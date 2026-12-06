-- Throttle Duitku transactionStatus calls.
--
-- Duitku rate-limits the status endpoint and can block a merchant for about an
-- hour when the limit is hit, so the payment-result page must not poll Duitku
-- on every request. `last_checked_at` records the last remote check and lets
-- the API skip Duitku when a check happened recently.
--
-- Run with: npm run db:migrate

alter table public.payments
  add column if not exists last_checked_at timestamptz;
