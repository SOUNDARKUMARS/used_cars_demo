-- ==========================================================================
-- SITE CONTENT CMS (Legal Policies, Shop Locations, FAQs)
-- Run this once in the Supabase SQL editor.
-- 1. Adds privacy_policy, terms_of_service, certification_standards to hero_content.
-- 2. Creates shop_locations table for unlimited showroom/hub Google Maps locations.
-- 3. Creates site_faqs table for homepage Frequently Asked Questions.
-- ==========================================================================

-- 1. Extend hero_content with legal & policy pages
ALTER TABLE public.hero_content
  ADD COLUMN IF NOT EXISTS privacy_policy TEXT NOT NULL DEFAULT 'At Harsha cars, we respect your privacy and are committed to protecting your personal information. We collect contact details (such as your name, phone number, email address, and location) only when you voluntarily submit a test drive request, car valuation inquiry, financing application, or contact form. We use this information solely to respond to your inquiry, arrange showroom visits, and provide vehicle-related services. We never sell or rent your personal data to third parties. For privacy requests or data deletion, contact us at +91 94882 12044.',
  ADD COLUMN IF NOT EXISTS terms_of_service TEXT NOT NULL DEFAULT 'By accessing and using the Harsha cars website, you agree to provide accurate contact details when booking test drives, requesting vehicle valuations, or submitting inquiries. All vehicle listings, prices, specifications, and availability are subject to prior sale and final verification at our showroom. Token advances, financing approvals, and RC transfer timelines are governed by the signed sale agreement at the time of purchase.',
  ADD COLUMN IF NOT EXISTS certification_standards TEXT NOT NULL DEFAULT 'Every vehicle at Harsha cars undergoes a comprehensive multi-point inspection covering engine performance, transmission, suspension, electrical systems, chassis integrity, and service history verification. We verify RC authenticity, insurance status, and zero-tampering odometer records before any car is listed for sale.';

-- 2. Create shop_locations table for unlimited Google Maps showroom locations
CREATE TABLE IF NOT EXISTS public.shop_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  hours TEXT NOT NULL DEFAULT 'Open daily · 9:30 AM – 8:30 PM',
  map_url TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS shop_locations_sort_idx
  ON public.shop_locations (is_active, sort_order, created_at);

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

-- Seed initial showroom locations if table is empty
INSERT INTO public.shop_locations (name, city, address, phone, hours, map_url, is_primary, sort_order, is_active)
SELECT
  'Harsha cars Tiruppur Mega Showroom',
  'Tiruppur',
  'Harsha cars, Tiruppur, Tamil Nadu',
  '+91 94882 12044',
  'Open today till 8:30 PM',
  'https://maps.app.goo.gl/KjjpTZFRVtCjvq9D6',
  true,
  1,
  true
WHERE NOT EXISTS (SELECT 1 FROM public.shop_locations);

INSERT INTO public.shop_locations (name, city, address, phone, hours, map_url, is_primary, sort_order, is_active)
SELECT
  'Harsha cars Branch Hub',
  'Tamil Nadu',
  'Visit our showroom via Google Maps',
  '+91 94882 12044',
  'Open today till 8:30 PM',
  'https://maps.app.goo.gl/N1oKy4xpe2u2SUHu5',
  false,
  2,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.shop_locations WHERE map_url = 'https://maps.app.goo.gl/N1oKy4xpe2u2SUHu5'
);

-- 3. Create site_faqs table for homepage FAQs
CREATE TABLE IF NOT EXISTS public.site_faqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS site_faqs_sort_idx
  ON public.site_faqs (is_active, sort_order, created_at);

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

-- Seed starter FAQs if table is empty
INSERT INTO public.site_faqs (question, answer, sort_order, is_active)
SELECT * FROM (
  VALUES
    ('Are all cars at Harsha cars inspected and certified?', 'Yes. Every vehicle goes through a thorough multi-point inspection covering engine, gearbox, suspension, electricals, and body condition, along with RC and service history verification.', 1, true),
    ('Can I book a test drive before deciding?', 'Absolutely. You can book a showroom visit or request a test drive directly from any car listing page, or call our team on +91 94882 12044.', 2, true),
    ('Do you offer used car financing and EMI options?', 'Yes, we partner with leading banks and NBFCs to offer flexible EMI plans with quick approval and minimal documentation.', 3, true),
    ('How does RC transfer and paperwork work?', 'Our team handles the complete RC transfer, insurance endorsement, and RTO documentation end-to-end so your ownership transfer is completely hassle-free.', 4, true)
) AS seed(question, answer, sort_order, is_active)
WHERE NOT EXISTS (SELECT 1 FROM public.site_faqs);
