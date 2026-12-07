-- Google Sheet export queue.
--
-- Every paid payment is queued here and then pushed to a Google Apps Script
-- Web App that appends a row to the client's spreadsheet. The queue exists so
-- a Sheets outage never blocks the payment callback: a failed push stays
-- `queued` and is retried by the daily cron or the admin "Resend" button.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate

create table if not exists public.sheet_exports (
  id bigserial primary key,
  payment_id uuid references public.payments(id) on delete cascade,
  booking_id uuid references public.booking_requests(id) on delete cascade,
  merchant_order_id text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

-- One row per payment: a duplicate callback must not append the same order
-- twice to the spreadsheet.
create unique index if not exists sheet_exports_payment_key
  on public.sheet_exports (payment_id);

create index if not exists sheet_exports_status_idx
  on public.sheet_exports (status, created_at);
