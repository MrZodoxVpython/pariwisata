-- Canyoning Bali — indexes for the queries that grow with booking volume.
--
-- 018_perf_indexes.sql
--
-- The availability lookups filter on (tour_id, date) for every calendar load
-- and every booking attempt. Without this index PostgreSQL scans the whole
-- booking_requests table once per request. The notifications queue is drained
-- by status, and payments are polled by merchant_order_id (already unique, but
-- the covering index keeps the status poll from touching the heap).
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate

create index if not exists booking_requests_tour_date_idx
  on public.booking_requests (tour_id, date);

create index if not exists booking_requests_date_idx
  on public.booking_requests (date);

create index if not exists notifications_status_created_idx
  on public.notifications (status, created_at);

create index if not exists payments_merchant_order_idx
  on public.payments (merchant_order_id);

create index if not exists webhook_logs_order_idx
  on public.webhook_logs (merchant_order_id, created_at desc);
