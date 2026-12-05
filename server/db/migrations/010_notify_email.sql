-- Canyoning Bali — route new booking/contact notifications to the team inbox.
--
-- Without notify_email the API still stores every message but never queues an
-- email, so the team only sees it in the admin panel. Default it to the public
-- contact address; an owner can still change it from the admin settings page.
--
-- Run with: npm run db:migrate

update public.site_settings
   set notify_email = coalesce(nullif(notify_email, ''), email),
       updated_at = now()
 where id = 1;
