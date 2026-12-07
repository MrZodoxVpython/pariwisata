-- Payment operations hardening.
--
-- Adds the pieces the payment flow was missing:
--   1. webhook_logs — every Duitku callback is recorded, including the ones we
--      reject (bad signature, unknown order, amount mismatch). Without this a
--      rejected callback only lived in the Vercel log and was lost on rotation.
--   2. payments.expires_at — lets a job mark stale pending payments as expired
--      instead of leaving them pending forever.
--   3. site_settings customer notification switches — confirmation messages can
--      go to the guest, not only to the admin inbox.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate

-- ---------------------------------------------------------------------------
-- Webhook audit trail
-- ---------------------------------------------------------------------------

create table if not exists public.webhook_logs (
  id bigserial primary key,
  provider text not null default 'duitku',
  merchant_order_id text,
  -- accepted = passed verification and was applied
  -- rejected = failed signature / unknown order / amount mismatch
  -- duplicate = valid but the payment was already final
  outcome text not null check (outcome in ('accepted', 'rejected', 'duplicate')),
  reason text,
  payload jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);

create index if not exists webhook_logs_created_idx
  on public.webhook_logs (created_at desc);

create index if not exists webhook_logs_order_idx
  on public.webhook_logs (merchant_order_id);

create index if not exists webhook_logs_outcome_idx
  on public.webhook_logs (outcome, created_at desc);

-- ---------------------------------------------------------------------------
-- Payment expiry
-- ---------------------------------------------------------------------------

alter table public.payments
  add column if not exists expires_at timestamptz;

-- Backfill existing rows so the expiry job has something to work with.
update public.payments
   set expires_at = created_at + interval '60 minutes'
 where expires_at is null;

create index if not exists payments_pending_expiry_idx
  on public.payments (status, expires_at)
  where status = 'pending';

-- ---------------------------------------------------------------------------
-- Customer notification switches
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists notify_customer_email boolean not null default true,
  add column if not exists notify_customer_whatsapp boolean not null default true;
