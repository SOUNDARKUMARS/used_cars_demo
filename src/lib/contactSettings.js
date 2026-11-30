import { supabase } from './supabase'

export const CONTACT_SETTINGS_STORAGE_KEY = 'harsha_contact_settings_cache'
export const CONTACT_SETTINGS_UPDATED_EVENT = 'harsha_contact_settings_updated'

export const DEFAULT_CONTACT_SETTINGS = {
  callPhone: '+91 94882 12044',
  whatsappPhone: '+91 94882 12044',
  showroomName: 'Harsha cars Tiruppur',
  showroomLocation: 'Tiruppur, Tamil Nadu',
  showroomAddress: '14, Avinashi Main Road, Gandhi Nagar, Tiruppur, Tamil Nadu - 641603',
  showroomHours: 'Open daily · 9:00 AM - 8:00 PM',
}

/**
 * Normalizes a phone string into digits suitable for WhatsApp (`91XXXXXXXXXX`).
 */
export function normalizeWhatsAppDigits(rawPhone = '') {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (!digits) return '919488212044'
  if (digits.length === 10) return `91${digits}`
  return digits
}

/**
 * Formats a clean `tel:` href value (e.g. `tel:+919488212044`).
 */
export function formatTelHref(rawPhone = '') {
  const cleaned = String(rawPhone || '').trim().replace(/[^\d+]/g, '')
  if (!cleaned) return 'tel:+919488212044'
  if (cleaned.startsWith('+')) return `tel:${cleaned}`
  if (cleaned.length === 10) return `tel:+91${cleaned}`
  return `tel:+${cleaned}`
}

export function getCachedContactSettings() {
  try {
    const raw = localStorage.getItem(CONTACT_SETTINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_CONTACT_SETTINGS }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_CONTACT_SETTINGS }
    return { ...DEFAULT_CONTACT_SETTINGS, ...(parsed.data || parsed) }
  } catch {
    return { ...DEFAULT_CONTACT_SETTINGS }
  }
}

export function saveCachedContactSettings(settings) {
  const normalized = { ...DEFAULT_CONTACT_SETTINGS, ...settings }
  try {
    localStorage.setItem(
      CONTACT_SETTINGS_STORAGE_KEY,
      JSON.stringify({ data: normalized, cachedAt: Date.now() })
    )
    window.dispatchEvent(new CustomEvent(CONTACT_SETTINGS_UPDATED_EVENT, { detail: normalized }))
  } catch {
    // ignore storage errors
  }
  return normalized
}

export async function fetchContactSettingsFromSupabase() {
  try {
    const { data, error } = await supabase
      .from('hero_content')
      .select('*')
      .eq('id', 'site')
      .maybeSingle()

    if (error || !data) {
      return getCachedContactSettings()
    }

    const cached = getCachedContactSettings()
    const mapped = {
      callPhone: data.call_phone || cached.callPhone || DEFAULT_CONTACT_SETTINGS.callPhone,
      whatsappPhone: data.whatsapp_phone || cached.whatsappPhone || DEFAULT_CONTACT_SETTINGS.whatsappPhone,
      showroomName: data.contact_name || cached.showroomName || DEFAULT_CONTACT_SETTINGS.showroomName,
      showroomLocation: data.contact_location || cached.showroomLocation || DEFAULT_CONTACT_SETTINGS.showroomLocation,
      showroomAddress: data.contact_address || cached.showroomAddress || DEFAULT_CONTACT_SETTINGS.showroomAddress,
      showroomHours: data.contact_hours || cached.showroomHours || DEFAULT_CONTACT_SETTINGS.showroomHours,
    }
    return saveCachedContactSettings(mapped)
  } catch {
    return getCachedContactSettings()
  }
}

export async function saveContactSettingsToSupabase(nextSettings) {
  const clean = {
    callPhone: String(nextSettings.callPhone || '').trim() || DEFAULT_CONTACT_SETTINGS.callPhone,
    whatsappPhone: String(nextSettings.whatsappPhone || '').trim() || DEFAULT_CONTACT_SETTINGS.whatsappPhone,
    showroomName: String(nextSettings.showroomName || '').trim() || DEFAULT_CONTACT_SETTINGS.showroomName,
    showroomLocation: String(nextSettings.showroomLocation || '').trim() || DEFAULT_CONTACT_SETTINGS.showroomLocation,
    showroomAddress: String(nextSettings.showroomAddress || '').trim() || DEFAULT_CONTACT_SETTINGS.showroomAddress,
    showroomHours: String(nextSettings.showroomHours || '').trim() || DEFAULT_CONTACT_SETTINGS.showroomHours,
  }

  saveCachedContactSettings(clean)

  const dbPatch = {
    call_phone: clean.callPhone,
    whatsapp_phone: clean.whatsappPhone,
    contact_name: clean.showroomName,
    contact_location: clean.showroomLocation,
    contact_address: clean.showroomAddress,
    contact_hours: clean.showroomHours,
    updated_at: new Date().toISOString(),
  }

  const { data: existing } = await supabase
    .from('hero_content')
    .select('id')
    .eq('id', 'site')
    .maybeSingle()

  const { error } = existing
    ? await supabase.from('hero_content').update(dbPatch).eq('id', 'site')
    : await supabase.from('hero_content').upsert([{ id: 'site', ...dbPatch }], { onConflict: 'id' })

  if (error) {
    throw new Error(
      error.code === 'PGRST204' || error.message?.includes('column')
        ? 'Saved locally, but Supabase hero_content needs the contact columns SQL migration to sync across devices.'
        : error.message
    )
  }

  return clean
}
