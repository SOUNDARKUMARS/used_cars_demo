import React, { useEffect, useState } from 'react'
import { ShieldCheck, Award, Clock, MapPin, Phone, ExternalLink } from 'lucide-react'
import BrandLogo from './BrandLogo'
import { BRAND_MAPS_URL, BRAND_NAME } from '../config/brand'
import {
  DEFAULT_SHOP_LOCATIONS,
  fetchShopLocationsFromSupabase,
  getCachedShopLocations,
  SHOP_LOCATIONS_STORAGE_KEY,
} from '../lib/supabase'

export default function Footer({ onNavigate, onGoHome, contactSettings = null }) {
  const goHome = () => (onGoHome ? onGoHome() : onNavigate('home'))
  const [locations, setLocations] = useState(() => getCachedShopLocations() || DEFAULT_SHOP_LOCATIONS)

  useEffect(() => {
    const handleUpdate = (e) => {
      if (e.type === 'nova_shop_locations_updated' && Array.isArray(e.detail)) {
        setLocations(e.detail)
      } else if (e.key === SHOP_LOCATIONS_STORAGE_KEY) {
        const cached = getCachedShopLocations()
        if (cached) setLocations(cached)
      }
    }
    window.addEventListener('nova_shop_locations_updated', handleUpdate)
    window.addEventListener('storage', handleUpdate)

    fetchShopLocationsFromSupabase()
      .then((rows) => {
        if (Array.isArray(rows) && rows.length > 0) setLocations(rows)
      })
      .catch(() => {})

    return () => {
      window.removeEventListener('nova_shop_locations_updated', handleUpdate)
      window.removeEventListener('storage', handleUpdate)
    }
  }, [])

  const activeLocations = locations.filter((l) => l.isActive !== false)
  const primaryLocation = activeLocations.find((l) => l.isPrimary) || activeLocations[0]
  const primaryMapUrl = primaryLocation?.mapUrl || BRAND_MAPS_URL
  const primaryAddress = primaryLocation?.address || primaryLocation?.name || 'Harsha cars, Tiruppur'
  const primaryPhone = contactSettings?.callPhone || primaryLocation?.phone || '+91 94882 12044'
  return (
    <footer className="w-full bg-[#0b0f19] text-slate-400 border-t border-slate-800/80 pt-12 pb-24 md:pb-16 text-xs">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
        {/* Top Feature Grid - Clean Minimal Monochrome */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 pb-10 border-b border-slate-800/70">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-slate-200" />
            </div>
            <div>
              <h4 className="font-semibold text-white text-xs sm:text-sm">200-Point Inspection</h4>
              <p className="text-slate-400 text-xs mt-0.5">Certified engine, body and diagnostics.</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center justify-center shrink-0">
              <Award className="w-4 h-4 text-slate-200" />
            </div>
            <div>
              <h4 className="font-semibold text-white text-xs sm:text-sm">1-Year Warranty</h4>
              <p className="text-slate-400 text-xs mt-0.5">Comprehensive engine and gearbox cover.</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4 text-slate-200" />
            </div>
            <div>
              <h4 className="font-semibold text-white text-xs sm:text-sm">7-Day Money Back</h4>
              <p className="text-slate-400 text-xs mt-0.5">100% full refund with zero questions.</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4 text-slate-200" />
            </div>
            <div>
              <h4 className="font-semibold text-white text-xs sm:text-sm">Doorstep Delivery</h4>
              <p className="text-slate-400 text-xs mt-0.5">Free test drive at your home or office.</p>
            </div>
          </div>
        </div>

        {/* Links & Details Columns */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8 py-10">
          {/* Brand Info */}
          <div className="md:col-span-2 space-y-3">
            <BrandLogo
              onDark
              imgClassName="h-11 sm:h-12 w-auto max-w-[280px] object-contain"
            />
            <p className="text-slate-400 text-xs leading-relaxed max-w-sm">
              Tamil Nadu’s certified pre-owned car marketplace. Verified service histories, fixed transparent pricing, and complete peace of mind.
            </p>
            <div className="pt-1 text-xs text-slate-300 space-y-1">
              <a
                href={primaryMapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 hover:text-white transition"
              >
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{primaryAddress}</span>
              </a>
              <p className="flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{primaryPhone}</span>
              </p>
            </div>
          </div>

          {/* Quick Nav */}
          <div>
            <h5 className="font-bold text-white text-xs tracking-wider uppercase mb-3">Explore</h5>
            <ul className="space-y-2 text-xs">
              <li>
                <button onClick={() => onNavigate('cars')} className="hover:text-white transition">
                  Browse All Cars
                </button>
              </li>
              <li>
                <button type="button" onClick={goHome} className="transition hover:text-white">
                  Body Types
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('sell')} className="hover:text-white transition">
                  Sell Your Car
                </button>
              </li>
              <li>
                <button onClick={() => onNavigate('finance')} className="hover:text-white transition">
                  EMI Calculator
                </button>
              </li>
            </ul>
          </div>

          {/* Locations */}
          <div>
            <h5 className="font-bold text-white text-xs tracking-wider uppercase mb-3">Hubs</h5>
            <ul className="space-y-2 text-xs">
              {activeLocations.length > 0 ? (
                activeLocations.map((loc) => (
                  <li key={loc.id || loc.name}>
                    <a
                      href={loc.mapUrl || BRAND_MAPS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 hover:text-white transition"
                    >
                      <span>{loc.name}</span>
                      <ExternalLink className="w-3 h-3 text-slate-500 shrink-0" />
                    </a>
                  </li>
                ))
              ) : (
                <li>Tiruppur Flagship Hub</li>
              )}
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-6 border-t border-slate-800/70 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <p>© 2026 {BRAND_NAME}. All rights reserved.</p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => onNavigate('privacy')} className="hover:text-slate-200 transition cursor-pointer">
              Privacy
            </button>
            <span>•</span>
            <button type="button" onClick={() => onNavigate('terms')} className="hover:text-slate-200 transition cursor-pointer">
              Terms
            </button>
            <span>•</span>
            <button type="button" onClick={() => onNavigate('certification')} className="hover:text-slate-200 transition cursor-pointer">
              Certification Standards
            </button>
          </div>
        </div>
      </div>
    </footer>
  )
}

