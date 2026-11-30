-- ==========================================================================
-- SITE CONTENT: SHOP LOCATIONS, FAQS, AND LEGAL / POLICY PAGES
-- Run this once in the Supabase SQL editor.
-- ==========================================================================

-- 1. Shop Locations (unlimited Google Maps hubs)
CREATE TABLE IF NOT EXISTS public.shop_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  maps_url TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  hours TEXT NOT NULL DEFAULT 'Open today till 8:30 PM',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS shop_locations_active_order_idx
  ON public.shop_locations (is_active, sort_order, created_at);

INSERT INTO public.shop_locations (name, city, address, maps_url, phone, hours, is_primary, is_active, sort_order)
SELECT
  'Harsha cars Tiruppur Mega Showroom',
  'Tiruppur',
  'Harsha cars, Tiruppur',
  'https://maps.app.goo.gl/N1oKy4xpe2u2SUHu5',
  '+91 94882 12044',
  'Open today till 8:30 PM',
  true,
  true,
  0
WHERE NOT EXISTS (SELECT 1 FROM public.shop_locations);

DROP TRIGGER IF EXISTS set_shop_locations_updated_at ON public.shop_locations;
CREATE TRIGGER set_shop_locations_updated_at
  BEFORE UPDATE ON public.shop_locations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.shop_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public select on shop_locations" ON public.shop_locations;
CREATE POLICY "Allow public select on shop_locations"
  ON public.shop_locations FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Allow public insert on shop_locations" ON public.shop_locations;
CREATE POLICY "Allow public insert on shop_locations"
  ON public.shop_locations FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update on shop_locations" ON public.shop_locations;
CREATE POLICY "Allow public update on shop_locations"
  ON public.shop_locations FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete on shop_locations" ON public.shop_locations;
CREATE POLICY "Allow public delete on shop_locations"
  ON public.shop_locations FOR DELETE TO anon, authenticated USING (true);


-- 2. Site FAQs
CREATE TABLE IF NOT EXISTS public.site_faqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS site_faqs_active_order_idx
  ON public.site_faqs (is_active, sort_order, created_at);

INSERT INTO public.site_faqs (question, answer, category, is_active, sort_order)
SELECT * FROM (
  VALUES
    (
      'Are all cars at Harsha cars inspected and verified?',
      'Yes. Every vehicle goes through a comprehensive 200-point inspection covering engine health, transmission, chassis, electricals, and service history before being listed.',
      'Quality & Inspection',
      true,
      0
    ),
    (
      'Do you provide financing and EMI options?',
      'Yes, we partner with leading banks and NBFCs to offer flexible EMI plans with quick approvals and transparent interest rates.',
      'Financing',
      true,
      1
    ),
    (
      'Can I book a test drive before deciding?',
      'Absolutely. You can book a showroom visit or request a doorstep test drive directly from any car listing page.',
      'Buying Process',
      true,
      2
    ),
    (
      'How does RC transfer and paperwork work?',
      'Our team handles the complete RC transfer, insurance endorsement, and RTO documentation so your ownership transfer is hassle-free.',
      'Paperwork',
      true,
      3
    )
) AS seed(question, answer, category, is_active, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.site_faqs);

DROP TRIGGER IF EXISTS set_site_faqs_updated_at ON public.site_faqs;
CREATE TRIGGER set_site_faqs_updated_at
  BEFORE UPDATE ON public.site_faqs
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.site_faqs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public select on site_faqs" ON public.site_faqs;
CREATE POLICY "Allow public select on site_faqs"
  ON public.site_faqs FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Allow public insert on site_faqs" ON public.site_faqs;
CREATE POLICY "Allow public insert on site_faqs"
  ON public.site_faqs FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update on site_faqs" ON public.site_faqs;
CREATE POLICY "Allow public update on site_faqs"
  ON public.site_faqs FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete on site_faqs" ON public.site_faqs;
CREATE POLICY "Allow public delete on site_faqs"
  ON public.site_faqs FOR DELETE TO anon, authenticated USING (true);


-- 3. Legal & Policy Pages (Privacy Policy, Terms, Certification Standards, etc.)
CREATE TABLE IF NOT EXISTS public.legal_pages (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

INSERT INTO public.legal_pages (slug, title, content, is_active, sort_order)
VALUES
  (
    'privacy',
    'Privacy Policy',
    E'At Harsha cars, we respect your privacy and are committed to protecting the personal information you share with us.\n\n1. Information We Collect\nWhen you browse listings, book a test drive, request a callback, or submit a car valuation request, we may collect your name, phone number, email address, and vehicle preferences.\n\n2. How We Use Your Information\nWe use your details solely to schedule test drives, share vehicle inspection reports, assist with financing and RC transfer, and respond to your inquiries.\n\n3. Data Protection & Sharing\nWe never sell your personal data. Information is shared only with trusted financing or RTO partners when you explicitly request loan or transfer assistance.\n\n4. Contact Us\nFor privacy questions or data removal requests, please contact our showroom team at +91 94882 12044.',
    true,
    0
  ),
  (
    'terms',
    'Terms & Conditions',
    E'Welcome to Harsha cars. By accessing our website or booking a vehicle through our platform, you agree to the following terms:\n\n1. Vehicle Listings & Pricing\nAll vehicle prices, specifications, and availability are maintained with care. Final on-road pricing, insurance, and RTO charges are confirmed at the time of booking.\n\n2. Test Drives & Reservations\nTest drives are subject to valid driving license verification and slot availability. Booking amounts, if any, are governed by the receipt issued at the showroom.\n\n3. Inspection & Warranty\nCertified vehicles include our inspection checklist and applicable engine/gearbox warranty terms as specified in your sale agreement.\n\n4. Updates\nHarsha cars may update these terms from time to time. Continued use of the site indicates acceptance of the latest terms.',
    true,
    1
  ),
  (
    'certification',
    'Certification Standards',
    E'Every certified vehicle at Harsha cars passes a structured 200-point quality and history check before reaching our showroom floor.\n\n1. Mechanical & Engine Health\nCompression, fluid levels, cooling system, clutch, transmission shifting, and suspension geometry are road-tested and diagnostically scanned.\n\n2. Body, Frame & Paint Integrity\nWe verify pillar, apron, and chassis integrity to ensure zero major structural accident history.\n\n3. Document & History Verification\nRC authenticity, hypothecation status, insurance history, and pending challans are verified prior to listing.',
    true,
    2
  )
ON CONFLICT (slug) DO NOTHING;

DROP TRIGGER IF EXISTS set_legal_pages_updated_at ON public.legal_pages;
CREATE TRIGGER set_legal_pages_updated_at
  BEFORE UPDATE ON public.legal_pages
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.legal_pages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public select on legal_pages" ON public.legal_pages;
CREATE POLICY "Allow public select on legal_pages"
  ON public.legal_pages FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Allow public insert on legal_pages" ON public.legal_pages;
CREATE POLICY "Allow public insert on legal_pages"
  ON public.legal_pages FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update on legal_pages" ON public.legal_pages;
CREATE POLICY "Allow public update on legal_pages"
  ON public.legal_pages FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete on legal_pages" ON public.legal_pages;
CREATE POLICY "Allow public delete on legal_pages"
  ON public.legal_pages FOR DELETE TO anon, authenticated USING (true);
