import { supabase } from './supabase'

// ==========================================
// DEFAULT FALLBACK DATA
// ==========================================

export const DEFAULT_SHOP_LOCATIONS = [
  {
    id: 'default-tiruppur',
    name: 'Harsha cars Tiruppur Mega Showroom',
    city: 'Tiruppur',
    address: 'Harsha cars, Tiruppur',
    mapsUrl: 'https://maps.app.goo.gl/N1oKy4xpe2u2SUHu5',
    phone: '+91 94882 12044',
    hours: 'Open today till 8:30 PM',
    isPrimary: true,
    isActive: true,
    sortOrder: 0,
  },
]

export const DEFAULT_SITE_FAQS = [
  {
    id: 'default-faq-1',
    question: 'Are all cars at Harsha cars inspected and verified?',
    answer:
      'Yes. Every vehicle goes through a comprehensive 200-point inspection covering engine health, transmission, chassis, electricals, and service history before being listed.',
    category: 'Quality & Inspection',
    isActive: true,
    sortOrder: 0,
  },
  {
    id: 'default-faq-2',
    question: 'Do you provide financing and EMI options?',
    answer:
      'Yes, we partner with leading banks and NBFCs to offer flexible EMI plans with quick approvals and transparent interest rates.',
    category: 'Financing',
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'default-faq-3',
    question: 'Can I book a test drive before deciding?',
    answer:
      'Absolutely. You can book a showroom visit or request a doorstep test drive directly from any car listing page.',
    category: 'Buying Process',
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 'default-faq-4',
    question: 'How does RC transfer and paperwork work?',
    answer:
      'Our team handles the complete RC transfer, insurance endorsement, and RTO documentation so your ownership transfer is hassle-free.',
    category: 'Paperwork',
    isActive: true,
    sortOrder: 3,
  },
]

export const DEFAULT_LEGAL_PAGES = [
  {
    slug: 'privacy',
    title: 'Privacy Policy',
    content:
      'At Harsha cars, we respect your privacy and are committed to protecting the personal information you share with us.\n\n1. Information We Collect\nWhen you browse listings, book a test drive, request a callback, or submit a car valuation request, we may collect your name, phone number, email address, and vehicle preferences.\n\n2. How We Use Your Information\nWe use your details solely to schedule test drives, share vehicle inspection reports, assist with financing and RC transfer, and respond to your inquiries.\n\n3. Data Protection & Sharing\nWe never sell your personal data. Information is shared only with trusted financing or RTO partners when you explicitly request loan or transfer assistance.\n\n4. Contact Us\nFor privacy questions or data removal requests, please contact our showroom team at +91 94882 12044.',
    isActive: true,
    sortOrder: 0,
    updatedAt: null,
  },
  {
    slug: 'terms',
    title: 'Terms & Conditions',
    content:
      'Welcome to Harsha cars. By accessing our website or booking a vehicle through our platform, you agree to the following terms:\n\n1. Vehicle Listings & Pricing\nAll vehicle prices, specifications, and availability are maintained with care. Final on-road pricing, insurance, and RTO charges are confirmed at the time of booking.\n\n2. Test Drives & Reservations\nTest drives are subject to valid driving license verification and slot availability. Booking amounts, if any, are governed by the receipt issued at the showroom.\n\n3. Inspection & Warranty\nCertified vehicles include our inspection checklist and applicable engine/gearbox warranty terms as specified in your sale agreement.\n\n4. Updates\nHarsha cars may update these terms from time to time. Continued use of the site indicates acceptance of the latest terms.',
    isActive: true,
    sortOrder: 1,
    updatedAt: null,
  },
  {
    slug: 'certification',
    title: 'Certification Standards',
    content:
      'Every certified vehicle at Harsha cars passes a structured 200-point quality and history check before reaching our showroom floor.\n\n1. Mechanical & Engine Health\nCompression, fluid levels, cooling system, clutch, transmission shifting, and suspension geometry are road-tested and diagnostically scanned.\n\n2. Body, Frame & Paint Integrity\nWe verify pillar, apron, and chassis integrity to ensure zero major structural accident history.\n\n3. Document & History Verification\nRC authenticity, hypothecation status, insurance history, and pending challans are verified prior to listing.',
    isActive: true,
    sortOrder: 2,
    updatedAt: null,
  },
]

// ==========================================
// CACHE KEYS & EVENTS
// ==========================================

export const SHOP_LOCATIONS_STORAGE_KEY = 'nova_shop_locations_cache'
export const SITE_FAQS_STORAGE_KEY = 'nova_site_faqs_cache'
export const LEGAL_PAGES_STORAGE_KEY = 'nova_legal_pages_cache'

export const SHOP_LOCATIONS_UPDATED_EVENT = 'nova_shop_locations_updated'
export const SITE_FAQS_UPDATED_EVENT = 'nova_site_faqs_updated'
export const LEGAL_PAGES_UPDATED_EVENT = 'nova_legal_pages_updated'

function readCache(key) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed?.data) ? parsed.data : null
  } catch {
    return null
  }
}

function writeCache(key, eventName, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ data, cachedAt: Date.now() }))
    window.dispatchEvent(new CustomEvent(eventName, { detail: data }))
  } catch (err) {
    console.error(`Failed saving cache for ${key}`, err)
  }
}

// ==========================================
// SHOP LOCATIONS
// ==========================================

export function mapShopLocationFromDb(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name || '',
    city: row.city || '',
    address: row.address || '',
    mapsUrl: row.maps_url || '',
    phone: row.phone || '',
    hours: row.hours || '',
    isPrimary: Boolean(row.is_primary),
    isActive: row.is_active !== false,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  }
}

export function mapShopLocationToDb(loc) {
  const payload = {
    name: (loc.name || '').trim(),
    city: (loc.city || '').trim(),
    address: (loc.address || '').trim(),
    maps_url: (loc.mapsUrl || '').trim(),
    phone: (loc.phone || '').trim(),
    hours: (loc.hours || '').trim(),
    is_primary: Boolean(loc.isPrimary),
    is_active: loc.isActive !== false,
    sort_order: Number(loc.sortOrder ?? 0),
    updated_at: new Date().toISOString(),
  }
  if (loc.id && !String(loc.id).startsWith('default-') && !String(loc.id).startsWith('temp-')) {
    payload.id = loc.id
  }
  return payload
}

export function getCachedShopLocations() {
  return readCache(SHOP_LOCATIONS_STORAGE_KEY)
}

export async function fetchShopLocationsFromSupabase() {
  const { data, error } = await supabase
    .from('shop_locations')
    .select('*')
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw error
  const mapped = (data || []).map(mapShopLocationFromDb).filter(Boolean)
  writeCache(SHOP_LOCATIONS_STORAGE_KEY, SHOP_LOCATIONS_UPDATED_EVENT, mapped)
  return mapped
}

export async function saveShopLocationToSupabase(loc) {
  const payload = mapShopLocationToDb(loc)
  if (payload.is_primary) {
    // Clear previous primary flag on other rows so there is a single flagship
    let clearQuery = supabase.from('shop_locations').update({ is_primary: false }).eq('is_primary', true)
    if (payload.id) {
      clearQuery = clearQuery.neq('id', payload.id)
    }
    await clearQuery
  }

  const query = payload.id
    ? supabase.from('shop_locations').upsert([payload], { onConflict: 'id' }).select().single()
    : supabase.from('shop_locations').insert([payload]).select().single()

  const { data, error } = await query
  if (error) throw error
  await fetchShopLocationsFromSupabase()
  return mapShopLocationFromDb(data)
}

export async function deleteShopLocationFromSupabase(id) {
  const { error } = await supabase.from('shop_locations').delete().eq('id', id)
  if (error) throw error
  return fetchShopLocationsFromSupabase()
}

// ==========================================
// SITE FAQS
// ==========================================

export function mapFaqFromDb(row) {
  if (!row) return null
  return {
    id: row.id,
    question: row.question || '',
    answer: row.answer || '',
    category: row.category || 'General',
    isActive: row.is_active !== false,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  }
}

export function mapFaqToDb(faq) {
  const payload = {
    question: (faq.question || '').trim(),
    answer: (faq.answer || '').trim(),
    category: (faq.category || 'General').trim(),
    is_active: faq.isActive !== false,
    sort_order: Number(faq.sortOrder ?? 0),
    updated_at: new Date().toISOString(),
  }
  if (faq.id && !String(faq.id).startsWith('default-') && !String(faq.id).startsWith('temp-')) {
    payload.id = faq.id
  }
  return payload
}

export function getCachedFaqs() {
  return readCache(SITE_FAQS_STORAGE_KEY)
}

export async function fetchFaqsFromSupabase() {
  const { data, error } = await supabase
    .from('site_faqs')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw error
  const mapped = (data || []).map(mapFaqFromDb).filter(Boolean)
  writeCache(SITE_FAQS_STORAGE_KEY, SITE_FAQS_UPDATED_EVENT, mapped)
  return mapped
}

export async function saveFaqToSupabase(faq) {
  const payload = mapFaqToDb(faq)
  const query = payload.id
    ? supabase.from('site_faqs').upsert([payload], { onConflict: 'id' }).select().single()
    : supabase.from('site_faqs').insert([payload]).select().single()
  const { data, error } = await query
  if (error) throw error
  await fetchFaqsFromSupabase()
  return mapFaqFromDb(data)
}

export async function deleteFaqFromSupabase(id) {
  const { error } = await supabase.from('site_faqs').delete().eq('id', id)
  if (error) throw error
  return fetchFaqsFromSupabase()
}

// ==========================================
// LEGAL & POLICY PAGES
// ==========================================

export function mapLegalPageFromDb(row) {
  if (!row) return null
  return {
    slug: row.slug,
    title: row.title || '',
    content: row.content || '',
    isActive: row.is_active !== false,
    sortOrder: Number(row.sort_order ?? 0),
    updatedAt: row.updated_at || null,
  }
}

export function mapLegalPageToDb(page) {
  return {
    slug: (page.slug || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, ''),
    title: (page.title || '').trim(),
    content: page.content || '',
    is_active: page.isActive !== false,
    sort_order: Number(page.sortOrder ?? 0),
    updated_at: new Date().toISOString(),
  }
}

export function getCachedLegalPages() {
  return readCache(LEGAL_PAGES_STORAGE_KEY)
}

export async function fetchLegalPagesFromSupabase() {
  const { data, error } = await supabase
    .from('legal_pages')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('slug', { ascending: true })
  if (error) throw error
  const mapped = (data || []).map(mapLegalPageFromDb).filter(Boolean)
  writeCache(LEGAL_PAGES_STORAGE_KEY, LEGAL_PAGES_UPDATED_EVENT, mapped)
  return mapped
}

export async function saveLegalPageToSupabase(page) {
  const payload = mapLegalPageToDb(page)
  const { data, error } = await supabase
    .from('legal_pages')
    .upsert([payload], { onConflict: 'slug' })
    .select()
    .single()
  if (error) throw error
  await fetchLegalPagesFromSupabase()
  return mapLegalPageFromDb(data)
}

export async function deleteLegalPageFromSupabase(slug) {
  const { error } = await supabase.from('legal_pages').delete().eq('slug', slug)
  if (error) throw error
  return fetchLegalPagesFromSupabase()
}
