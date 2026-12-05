-- Canyoning Bali — canonical public contact email.
--
-- The seeded site_settings row and the policy HTML still pointed at the old
-- placeholder address (hello@canyoningbali.com). The client reads the address
-- from the API, so editing the source files alone did not change what visitors
-- saw. This migration updates the stored rows; it is safe to run repeatedly.
--
-- Run with: npm run db:migrate

update public.site_settings
   set email = 'info@canyoningbali.id',
       updated_at = now()
 where email = 'hello@canyoningbali.com';

update public.policies
   set html = replace(html, 'hello@canyoningbali.com', 'info@canyoningbali.id'),
       updated_at = now()
 where html like '%hello@canyoningbali.com%';
