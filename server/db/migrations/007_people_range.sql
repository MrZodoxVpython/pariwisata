-- Canyoning Bali — align the guests check with per-tour daily capacity.
--
-- booking_requests.people was checked against 1..8 while tours.daily_capacity
-- may be raised up to 50 in the admin panel. A valid large group booking then
-- failed the database constraint and surfaced as an internal error instead of
-- a friendly message. Capacity is enforced per tour + date by the booking
-- routes; the column check only guards against nonsense values.
--
-- Run with: npm run db:migrate

alter table public.booking_requests
  drop constraint if exists booking_requests_people_check;
alter table public.booking_requests
  add constraint booking_requests_people_check check (people between 1 and 50);

alter table public.contact_messages
  drop constraint if exists contact_messages_people_check;
alter table public.contact_messages
  add constraint contact_messages_people_check check (people between 1 and 50);
