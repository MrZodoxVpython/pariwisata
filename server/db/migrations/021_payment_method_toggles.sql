-- ---------------------------------------------------------------------------
-- 021_payment_method_toggles.sql — admin switches for each payment method
--
-- DOKU returns "PAYMENT CHANNEL IS INACTIVE" for a channel that is not enabled
-- on the merchant account. The guest cannot fix that, and until it is resolved
-- every checkout attempt with that method fails. These columns let an admin
-- stop offering a method from Site settings instead of waiting for a deploy.
--
-- Defaults keep the previous behaviour: every method stays on, so this
-- migration changes nothing until someone flips a switch.
--
-- Safe to run repeatedly.
--
-- Run with: npm run db:migrate
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists pay_qris_enabled boolean not null default true,
  add column if not exists pay_va_enabled boolean not null default true,
  add column if not exists pay_card_enabled boolean not null default true;
