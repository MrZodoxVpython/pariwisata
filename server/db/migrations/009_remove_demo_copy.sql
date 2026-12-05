-- Canyoning Bali — remove "demo / simulated payment" copy from stored content.
--
-- The public site is a live booking site, so the seeded FAQ, article and policy
-- text must not describe the checkout as a demo. This migration rewrites the
-- stored rows and is safe to run repeatedly.
--
-- Run with: npm run db:migrate

-- FAQ: "How do I confirm and pay?"
update public.faqs
   set answer = replace(
         replace(answer,
           ' The checkout on this demo site simulates payment only.',
           ''),
         'The checkout on this demo site simulates payment only. ',
         ''),
       i18n = replace(i18n::text,
         'Checkout di situs demo ini hanya mensimulasikan pembayaran. ',
         '')::jsonb
 where answer like '%demo site simulates payment only%'
    or answer like '%demo%simulat%';

-- Articles: the "Payment" section of the terms article.
update public.articles
   set body = replace(
         body,
         'This demo site offers card, Bank Bersama transfer and QRIS in a simulated checkout; no real payment is processed. In production, the balance would be payable before departure or on the day, as agreed in your confirmation.',
         'Card, Bank Bersama transfer and QRIS are available. Any balance is payable before departure or on the day, as agreed in your confirmation.'
       )
 where body like '%demo site offers%';

-- Policies: the terms page.
update public.policies
   set html = replace(
         html,
         'This demo site offers card, Bank Bersama transfer and QRIS in a simulated checkout; no real payment is processed. In production, the balance would be payable before departure or on the day, as agreed in your confirmation.',
         'Card, Bank Bersama transfer and QRIS are available. Any balance is payable before departure or on the day, as agreed in your confirmation.'
       ),
       updated_at = now()
 where html like '%demo site offers%';
