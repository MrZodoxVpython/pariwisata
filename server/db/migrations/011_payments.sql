-- Canyoning Bali — Duitku payment gateway (QRIS + ATM Bersama).
--
-- Adds payment tracking to booking_requests and a payments table that stores
-- every Duitku transaction and callback. Safe to run repeatedly.
--
-- Run with: npm run db:migrate

-- Payment columns on the booking itself.
alter table public.booking_requests
  add column if not exists payment_method text,
  add column if not exists payment_plan text,
  add column if not exists payment_amount bigint,
  add column if not exists merchant_order_id text,
  add column if not exists paid_at timestamptz;

-- One row per Duitku transaction attempt.
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.booking_requests(id) on delete cascade,
  merchant_order_id text not null unique,
  reference text,
  payment_method text not null,
  payment_plan text not null,
  amount bigint not null,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'expired', 'cancelled')),
  payment_url text,
  va_number text,
  qr_string text,
  callback_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payments_booking_idx
  on public.payments (booking_id);

create index if not exists payments_status_idx
  on public.payments (status);
