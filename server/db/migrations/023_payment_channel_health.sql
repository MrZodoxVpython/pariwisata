-- Canyoning Bali — remember which DOKU channels are actually usable.
--
-- DOKU reports a channel that is not activated for the merchant account as
-- HTTP 400 "PAYMENT CHANNEL IS INACTIVE". That is an account-side setting, but
-- nothing about our request changes until the merchant activates it, so the
-- site kept offering QRIS and card and every guest who picked one got
-- "Metode pembayaran ini sedang tidak tersedia".
--
-- This table lets the API hide a method after the gateway has refused it, and
-- retry it after a cool-down so a freshly activated channel comes back on its
-- own without a deploy.
create table if not exists public.payment_channel_health (
  method text primary key,
  -- 'inactive' is set when DOKU answers "PAYMENT CHANNEL IS INACTIVE".
  state text not null default 'unknown' check (state in ('unknown', 'inactive')),
  reason text,
  -- When the channel was last refused. Availability retries once this is older
  -- than the cool-down, so activation is picked up automatically.
  checked_at timestamptz,
  failures integer not null default 0,
  updated_at timestamptz not null default now()
);

-- The API reads every row on each /methods call; the table is tiny, but keep
-- the access pattern explicit rather than relying on a sequential scan later.
create index if not exists payment_channel_health_checked_at_idx
  on public.payment_channel_health (checked_at);
