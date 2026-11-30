import React, { useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_HERO_CONTENT,
  DEFAULT_SHOP_LOCATIONS,
  DEFAULT_SITE_FAQS,
  fetchHeroContentFromSupabase,
  saveHeroContentToSupabase,
  getCachedHeroContent,
  fetchShopLocationsFromSupabase,
  upsertShopLocationToSupabase,
  deleteShopLocationFromSupabase,
  getCachedShopLocations,
  fetchSiteFaqsFromSupabase,
  upsertSiteFaqToSupabase,
  deleteSiteFaqFromSupabase,
  getCachedSiteFaqs,
} from '../lib/supabase'
import {
  getVehicleThumbnail,
  formatCreationDate,
  formatCreationTime,
} from '../data/carStorage'
import HtmlRichEditor from './HtmlRichEditor'

function isHeroCandidate(car) {
  if (!car) return false
  if (car.showInHero) return true
  if (car.isDraft || car.listingStatus === 'Draft' || car.listingStatus === 'Sold') return false
  return true
}

const EMPTY_LOCATION_FORM = {
  id: null,
  name: '',
  city: '',
  address: '',
  phone: '+91 94882 12044',
  hours: 'Open today till 8:30 PM',
  mapUrl: '',
  isPrimary: false,
  sortOrder: 0,
  isActive: true,
}

const EMPTY_FAQ_FORM = {
  id: null,
  question: '',
  answer: '',
  sortOrder: 0,
  isActive: true,
}

export default function HeroPageEditor({ cars = [], onToggleHero }) {
  const [section, setSection] = useState('hero') // 'hero' | 'locations' | 'faqs' | 'legal'

  // Hero & Legal state (stored in hero_content)
  const [form, setForm] = useState(() => getCachedHeroContent() || DEFAULT_HERO_CONTENT)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const [query, setQuery] = useState('')
  const [heroOverrides, setHeroOverrides] = useState({})

  // Locations state
  const [locations, setLocations] = useState(() => getCachedShopLocations() || DEFAULT_SHOP_LOCATIONS)
  const [locLoading, setLocLoading] = useState(true)
  const [locSaving, setLocSaving] = useState(false)
  const [locForm, setLocForm] = useState(EMPTY_LOCATION_FORM)
  const [locMessage, setLocMessage] = useState(null)

  // FAQs state
  const [faqs, setFaqs] = useState(() => getCachedSiteFaqs() || DEFAULT_SITE_FAQS)
  const [faqLoading, setFaqLoading] = useState(true)
  const [faqSaving, setFaqSaving] = useState(false)
  const [faqForm, setFaqForm] = useState(EMPTY_FAQ_FORM)
  const [faqMessage, setFaqMessage] = useState(null)

  useEffect(() => {
    let active = true

    fetchHeroContentFromSupabase()
      .then((content) => {
        if (active && content) setForm(content)
      })
      .catch((err) => {
        if (active) {
          setMessage({
            type: 'danger',
            text: err.message || 'Site content table is not available yet. Run the SQL migration, then reload.',
          })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    fetchShopLocationsFromSupabase()
      .then((rows) => {
        if (active && Array.isArray(rows)) setLocations(rows)
      })
      .catch((err) => {
        if (active) {
          setLocMessage({
            type: 'warning',
            text: err.message || 'Shop locations table not found yet. Run supabase/migrations/20261129000000_site_content_cms.sql.',
          })
        }
      })
      .finally(() => {
        if (active) setLocLoading(false)
      })

    fetchSiteFaqsFromSupabase()
      .then((rows) => {
        if (active && Array.isArray(rows)) setFaqs(rows)
      })
      .catch((err) => {
        if (active) {
          setFaqMessage({
            type: 'warning',
            text: err.message || 'FAQs table not found yet. Run supabase/migrations/20261129000000_site_content_cms.sql.',
          })
        }
      })
      .finally(() => {
        if (active) setFaqLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    setHeroOverrides((prev) => {
      const next = { ...prev }
      let changed = false
      for (const [id, val] of Object.entries(prev)) {
        const matchingCar = cars.find((c) => String(c.id) === String(id))
        if (matchingCar && Boolean(matchingCar.showInHero) === val) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [cars])

  const handleToggle = (car) => {
    const current = heroOverrides[car.id] !== undefined ? heroOverrides[car.id] : Boolean(car.showInHero)
    const next = !current
    setHeroOverrides((prev) => ({ ...prev, [car.id]: next }))
    if (onToggleHero) onToggleHero(car, next)
  }

  const listedCars = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return cars
      .filter(isHeroCandidate)
      .filter((car) => {
        if (!needle) return true
        const haystack = `${car.title || ''} ${car.make || ''} ${car.model || ''} ${car.variant || ''}`.toLowerCase()
        return haystack.includes(needle)
      })
      .sort((a, b) => {
        const aHero = heroOverrides[a.id] !== undefined ? heroOverrides[a.id] : Boolean(a.showInHero)
        const bHero = heroOverrides[b.id] !== undefined ? heroOverrides[b.id] : Boolean(b.showInHero)
        return Number(bHero) - Number(aHero)
      })
  }, [cars, query, heroOverrides])

  const markedCount = cars.filter((car) => {
    const isHero = heroOverrides[car.id] !== undefined ? heroOverrides[car.id] : Boolean(car.showInHero)
    return isHero && car.listingStatus !== 'Sold' && car.listingStatus !== 'Draft' && !car.isDraft
  }).length

  const setField = (key) => (event) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }))
  }

  const handleSaveHeroOrLegal = async (event) => {
    event.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      const saved = await saveHeroContentToSupabase(form)
      setForm(saved)
      setMessage({
        type: 'success',
        text: section === 'legal'
          ? 'Privacy policy, terms, and certification standards saved. They are live on the website.'
          : 'Hero page content saved. It is live on the home page.',
      })
    } catch (err) {
      setMessage({
        type: 'danger',
        text: err.message || 'Could not save. Run supabase/migrations/20261129000000_site_content_cms.sql first.',
      })
    } finally {
      setSaving(false)
    }
  }

  // --- Shop Locations handlers ---
  const handleSaveLocation = async (event) => {
    event.preventDefault()
    if (!locForm.name.trim() || !locForm.mapUrl.trim()) {
      setLocMessage({ type: 'danger', text: 'Location name and Google Maps URL are required.' })
      return
    }
    setLocSaving(true)
    setLocMessage(null)
    try {
      await upsertShopLocationToSupabase(locForm)
      const fresh = await fetchShopLocationsFromSupabase()
      setLocations(fresh)
      setLocForm({ ...EMPTY_LOCATION_FORM, sortOrder: fresh.length + 1 })
      setLocMessage({
        type: 'success',
        text: locForm.id ? 'Location updated and live on the website.' : 'New showroom location added and live on the website.',
      })
    } catch (err) {
      setLocMessage({
        type: 'danger',
        text: err.message || 'Could not save location. Make sure you ran the SQL migration.',
      })
    } finally {
      setLocSaving(false)
    }
  }

  const handleEditLocation = (loc) => {
    setLocForm({
      id: loc.id,
      name: loc.name || '',
      city: loc.city || '',
      address: loc.address || '',
      phone: loc.phone || '',
      hours: loc.hours || '',
      mapUrl: loc.mapUrl || '',
      isPrimary: Boolean(loc.isPrimary),
      sortOrder: Number(loc.sortOrder ?? 0),
      isActive: loc.isActive !== false,
    })
    setLocMessage(null)
  }

  const handleDeleteLocation = async (loc) => {
    if (!window.confirm(`Delete "${loc.name}"?`)) return
    setLocMessage(null)
    try {
      await deleteShopLocationFromSupabase(loc.id)
      const fresh = await fetchShopLocationsFromSupabase()
      setLocations(fresh)
      if (locForm.id === loc.id) setLocForm(EMPTY_LOCATION_FORM)
      setLocMessage({ type: 'success', text: 'Location deleted.' })
    } catch (err) {
      setLocMessage({ type: 'danger', text: err.message || 'Failed to delete location.' })
    }
  }

  const handleToggleLocationActive = async (loc) => {
    try {
      await upsertShopLocationToSupabase({ ...loc, isActive: !loc.isActive })
      const fresh = await fetchShopLocationsFromSupabase()
      setLocations(fresh)
    } catch (err) {
      setLocMessage({ type: 'danger', text: err.message || 'Failed to update location status.' })
    }
  }

  // --- FAQs handlers ---
  const handleSaveFaq = async (event) => {
    event.preventDefault()
    if (!faqForm.question.trim() || !faqForm.answer.trim()) {
      setFaqMessage({ type: 'danger', text: 'Both question and answer are required.' })
      return
    }
    setFaqSaving(true)
    setFaqMessage(null)
    try {
      await upsertSiteFaqToSupabase(faqForm)
      const fresh = await fetchSiteFaqsFromSupabase()
      setFaqs(fresh)
      setFaqForm({ ...EMPTY_FAQ_FORM, sortOrder: fresh.length + 1 })
      setFaqMessage({
        type: 'success',
        text: faqForm.id ? 'FAQ updated and live on the home page.' : 'New FAQ added and live on the home page.',
      })
    } catch (err) {
      setFaqMessage({
        type: 'danger',
        text: err.message || 'Could not save FAQ. Make sure you ran the SQL migration.',
      })
    } finally {
      setFaqSaving(false)
    }
  }

  const handleEditFaq = (faq) => {
    setFaqForm({
      id: faq.id,
      question: faq.question || '',
      answer: faq.answer || '',
      sortOrder: Number(faq.sortOrder ?? 0),
      isActive: faq.isActive !== false,
    })
    setFaqMessage(null)
  }

  const handleDeleteFaq = async (faq) => {
    if (!window.confirm(`Delete FAQ: "${faq.question}"?`)) return
    setFaqMessage(null)
    try {
      await deleteSiteFaqFromSupabase(faq.id)
      const fresh = await fetchSiteFaqsFromSupabase()
      setFaqs(fresh)
      if (faqForm.id === faq.id) setFaqForm(EMPTY_FAQ_FORM)
      setFaqMessage({ type: 'success', text: 'FAQ deleted.' })
    } catch (err) {
      setFaqMessage({ type: 'danger', text: err.message || 'Failed to delete FAQ.' })
    }
  }

  const handleToggleFaqActive = async (faq) => {
    try {
      await upsertSiteFaqToSupabase({ ...faq, isActive: !faq.isActive })
      const fresh = await fetchSiteFaqsFromSupabase()
      setFaqs(fresh)
    } catch (err) {
      setFaqMessage({ type: 'danger', text: err.message || 'Failed to update FAQ status.' })
    }
  }

  const activeLocationsCount = locations.filter((l) => l.isActive !== false).length
  const activeFaqsCount = faqs.filter((f) => f.isActive !== false).length

  return (
    <>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-3 mb-3">
        <div>
          <h1 className="h4 mb-1 fw-bold">Site Content</h1>
          <p className="text-muted small mb-0">
            Manage the hero banner, showroom locations, FAQs, and privacy &amp; legal pages in one place.
          </p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <span className="badge bg-dark">{markedCount} on hero</span>
          <span className="badge bg-secondary">{activeLocationsCount} locations</span>
          <span className="badge bg-secondary">{activeFaqsCount} FAQs</span>
        </div>
      </div>

      {/* Sub-navigation pills inside Site Content tab */}
      <ul className="nav nav-pills gap-2 mb-4 bg-white p-2 rounded border shadow-sm">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link btn-sm ${section === 'hero' ? 'active bg-dark text-white' : 'text-dark'}`}
            onClick={() => setSection('hero')}
          >
            <i className="bi bi-image me-1"></i> Hero &amp; Carousel
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link btn-sm ${section === 'locations' ? 'active bg-dark text-white' : 'text-dark'}`}
            onClick={() => setSection('locations')}
          >
            <i className="bi bi-geo-alt me-1"></i> Shop Locations ({locations.length})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link btn-sm ${section === 'faqs' ? 'active bg-dark text-white' : 'text-dark'}`}
            onClick={() => setSection('faqs')}
          >
            <i className="bi bi-question-circle me-1"></i> FAQs ({faqs.length})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link btn-sm ${section === 'legal' ? 'active bg-dark text-white' : 'text-dark'}`}
            onClick={() => setSection('legal')}
          >
            <i className="bi bi-shield-check me-1"></i> Privacy &amp; Legal
          </button>
        </li>
      </ul>

      {/* ====================================================================
          SECTION 1: HERO & CAROUSEL
         ==================================================================== */}
      {section === 'hero' && (
        <>
          {message && (
            <div className={`alert alert-${message.type} py-2 small`} role="status">
              {message.text}
            </div>
          )}

          <form onSubmit={handleSaveHeroOrLegal} className="card border-0 shadow-sm p-4 mb-4">
            <h2 className="h6 fw-bold mb-3">Page copy</h2>
            <div className="row g-3">
              <div className="col-12">
                <label className="form-label small fw-semibold" htmlFor="hero-eyebrow">Line above the headline</label>
                <input id="hero-eyebrow" className="form-control" value={form.eyebrow} onChange={setField('eyebrow')} disabled={loading} />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold" htmlFor="hero-headline">Headline</label>
                <input id="hero-headline" className="form-control" value={form.headline} onChange={setField('headline')} disabled={loading} required />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold" htmlFor="hero-accent">Headline second line</label>
                <input id="hero-accent" className="form-control" value={form.headlineAccent} onChange={setField('headlineAccent')} disabled={loading} />
              </div>
              <div className="col-12">
                <label className="form-label small fw-semibold" htmlFor="hero-description">Text under the headline</label>
                <textarea id="hero-description" className="form-control" rows="2" value={form.description} onChange={setField('description')} disabled={loading} />
              </div>
            </div>

            <h2 className="h6 fw-bold mt-4 mb-3">Three stats</h2>
            <div className="row g-3">
              {[1, 2, 3].map((n) => (
                <div className="col-md-4" key={n}>
                  <div className="border rounded p-3 h-100">
                    <div className="small text-muted mb-2">Stat {n}</div>
                    <label className="form-label small fw-semibold" htmlFor={`hero-stat-${n}-value`}>Value</label>
                    <input
                      id={`hero-stat-${n}-value`}
                      className="form-control mb-2"
                      value={form[`stat${n}Value`]}
                      onChange={setField(`stat${n}Value`)}
                      disabled={loading}
                    />
                    <label className="form-label small fw-semibold" htmlFor={`hero-stat-${n}-label`}>Label</label>
                    <input
                      id={`hero-stat-${n}-label`}
                      className="form-control"
                      value={form[`stat${n}Label`]}
                      onChange={setField(`stat${n}Label`)}
                      disabled={loading}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <button type="submit" className="btn btn-dark" disabled={saving || loading}>
                {saving ? 'Saving...' : 'Save hero content'}
              </button>
            </div>
          </form>

          <div className="card border-0 shadow-sm">
            <div className="card-body border-bottom d-flex flex-column flex-md-row gap-3 align-items-md-center justify-content-between">
              <div>
                <h2 className="h6 fw-bold mb-1">Cars on the hero</h2>
                <p className="text-muted small mb-0">Turn a car on and it appears in the home page carousel, using its own photo, price, and specs.</p>
              </div>
              <input
                type="search"
                className="form-control"
                style={{ maxWidth: 280 }}
                placeholder="Search inventory"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th style={{ width: 90 }}>Hero</th>
                    <th>Vehicle</th>
                    <th style={{ minWidth: 130 }}>Created</th>
                    <th>Price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {listedCars.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="text-center text-muted py-4">No cars match.</td>
                    </tr>
                  ) : (
                    listedCars.map((car) => {
                      const isChecked = heroOverrides[car.id] !== undefined ? heroOverrides[car.id] : Boolean(car.showInHero)
                      return (
                        <tr key={car.id}>
                          <td>
                            <div className="form-check form-switch mb-0">
                              <input
                                className="form-check-input"
                                type="checkbox"
                                role="switch"
                                id={`hero-car-${car.id}`}
                                checked={isChecked}
                                onChange={() => handleToggle(car)}
                                aria-label={`Show ${car.title} on the hero`}
                              />
                            </div>
                          </td>
                          <td>
                            <div className="d-flex align-items-center gap-2.5">
                              <img
                                src={getVehicleThumbnail(car)}
                                alt={car.title}
                                className="rounded border flex-shrink-0"
                                style={{ width: 68, height: 48, objectFit: 'contain', background: '#f8fafc' }}
                                onError={(e) => {
                                  e.target.src = '/mock_cars/honda_city_front.jpg'
                                }}
                              />
                              <div style={{ minWidth: 0 }}>
                                <div className="fw-semibold small text-truncate" style={{ maxWidth: 280 }}>{car.title}</div>
                                <div className="text-muted text-truncate" style={{ fontSize: 12, maxWidth: 280 }}>
                                  {car.km} · {car.fuel} · {car.transmission}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="small text-nowrap">
                            <div className="fw-semibold text-dark">{formatCreationDate(car.createdAt || car.created_at)}</div>
                            <div className="text-muted" style={{ fontSize: 11 }}>
                              {formatCreationTime(car.createdAt || car.created_at)}
                            </div>
                          </td>
                          <td className="small fw-semibold">{car.priceFormatted}</td>
                          <td className="small">
                            <span className={`badge rounded-pill ${car.listingStatus === 'Available' || !car.listingStatus ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary'}`}>
                              {car.listingStatus || 'Available'}
                            </span>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ====================================================================
          SECTION 2: SHOP LOCATIONS
         ==================================================================== */}
      {section === 'locations' && (
        <>
          {locMessage && (
            <div className={`alert alert-${locMessage.type} py-2 small`} role="status">
              {locMessage.text}
            </div>
          )}

          <form onSubmit={handleSaveLocation} className="card border-0 shadow-sm p-4 mb-4">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h2 className="h6 fw-bold mb-0">
                {locForm.id ? 'Edit showroom location' : 'Add a showroom location'}
              </h2>
              {locForm.id && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setLocForm(EMPTY_LOCATION_FORM)}
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label small fw-semibold" htmlFor="loc-name">Showroom / Hub Name *</label>
                <input
                  id="loc-name"
                  className="form-control"
                  placeholder="e.g. Harsha cars Tiruppur Mega Showroom"
                  value={locForm.name}
                  onChange={(e) => setLocForm((p) => ({ ...p, name: e.target.value }))}
                  required
                />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold" htmlFor="loc-city">City / Area</label>
                <input
                  id="loc-city"
                  className="form-control"
                  placeholder="e.g. Tiruppur"
                  value={locForm.city}
                  onChange={(e) => setLocForm((p) => ({ ...p, city: e.target.value }))}
                />
              </div>
              <div className="col-md-8">
                <label className="form-label small fw-semibold" htmlFor="loc-map">Google Maps URL *</label>
                <div className="input-group">
                  <input
                    id="loc-map"
                    type="url"
                    className="form-control"
                    placeholder="https://maps.app.goo.gl/..."
                    value={locForm.mapUrl}
                    onChange={(e) => setLocForm((p) => ({ ...p, mapUrl: e.target.value }))}
                    required
                  />
                  {locForm.mapUrl && (
                    <a
                      href={locForm.mapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-outline-secondary"
                    >
                      Open Map
                    </a>
                  )}
                </div>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold" htmlFor="loc-phone">Phone</label>
                <input
                  id="loc-phone"
                  className="form-control"
                  placeholder="+91 94882 12044"
                  value={locForm.phone}
                  onChange={(e) => setLocForm((p) => ({ ...p, phone: e.target.value }))}
                />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold" htmlFor="loc-address">Full Address</label>
                <input
                  id="loc-address"
                  className="form-control"
                  placeholder="Street, landmark, city"
                  value={locForm.address}
                  onChange={(e) => setLocForm((p) => ({ ...p, address: e.target.value }))}
                />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold" htmlFor="loc-hours">Opening Hours</label>
                <input
                  id="loc-hours"
                  className="form-control"
                  placeholder="Open today till 8:30 PM"
                  value={locForm.hours}
                  onChange={(e) => setLocForm((p) => ({ ...p, hours: e.target.value }))}
                />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold" htmlFor="loc-order">Order</label>
                <input
                  id="loc-order"
                  type="number"
                  className="form-control"
                  value={locForm.sortOrder}
                  onChange={(e) => setLocForm((p) => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
                />
              </div>
              <div className="col-12 d-flex flex-wrap gap-4 pt-1">
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="loc-primary"
                    checked={locForm.isPrimary}
                    onChange={(e) => setLocForm((p) => ({ ...p, isPrimary: e.target.checked }))}
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="loc-primary">
                    Primary / Flagship Showroom
                  </label>
                </div>
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="loc-active"
                    checked={locForm.isActive}
                    onChange={(e) => setLocForm((p) => ({ ...p, isActive: e.target.checked }))}
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="loc-active">
                    Visible on website
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <button type="submit" className="btn btn-dark" disabled={locSaving}>
                {locSaving ? 'Saving...' : locForm.id ? 'Update location' : 'Add location'}
              </button>
            </div>
          </form>

          <div className="card border-0 shadow-sm">
            <div className="card-body border-bottom d-flex justify-content-between align-items-center">
              <div>
                <h2 className="h6 fw-bold mb-0">Configured Showroom Locations</h2>
                <p className="text-muted small mb-0">Add as many Google Maps locations as needed. Active ones appear on the Home page and Footer.</p>
              </div>
            </div>
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Location</th>
                    <th>Google Maps</th>
                    <th>Hours &amp; Phone</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {locLoading ? (
                    <tr><td colSpan="5" className="text-center text-muted py-4">Loading locations...</td></tr>
                  ) : locations.length === 0 ? (
                    <tr><td colSpan="5" className="text-center text-muted py-4">No locations added yet.</td></tr>
                  ) : (
                    locations.map((loc) => (
                      <tr key={loc.id}>
                        <td>
                          <div className="fw-semibold small d-flex align-items-center gap-2">
                            <span>{loc.name}</span>
                            {loc.isPrimary && <span className="badge bg-dark">Flagship</span>}
                          </div>
                          <div className="text-muted" style={{ fontSize: 12 }}>
                            {loc.address || loc.city || '—'}
                          </div>
                        </td>
                        <td className="small">
                          {loc.mapUrl ? (
                            <a href={loc.mapUrl} target="_blank" rel="noopener noreferrer" className="text-decoration-none">
                              <i className="bi bi-geo-alt-fill text-danger me-1"></i>
                              Open Maps
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="small">
                          <div>{loc.hours || '—'}</div>
                          <div className="text-muted" style={{ fontSize: 12 }}>{loc.phone || '—'}</div>
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() => handleToggleLocationActive(loc)}
                            className={`badge border-0 ${loc.isActive !== false ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}
                          >
                            {loc.isActive !== false ? 'Active' : 'Hidden'}
                          </button>
                        </td>
                        <td className="text-end text-nowrap">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-dark me-2"
                            onClick={() => handleEditLocation(loc)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => handleDeleteLocation(loc)}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ====================================================================
          SECTION 3: FAQs
         ==================================================================== */}
      {section === 'faqs' && (
        <>
          {faqMessage && (
            <div className={`alert alert-${faqMessage.type} py-2 small`} role="status">
              {faqMessage.text}
            </div>
          )}

          <form onSubmit={handleSaveFaq} className="card border-0 shadow-sm p-4 mb-4">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h2 className="h6 fw-bold mb-0">
                {faqForm.id ? 'Edit FAQ' : 'Add a new FAQ'}
              </h2>
              {faqForm.id && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setFaqForm(EMPTY_FAQ_FORM)}
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="row g-3">
              <div className="col-md-10">
                <label className="form-label small fw-semibold" htmlFor="faq-question">Question *</label>
                <input
                  id="faq-question"
                  className="form-control"
                  placeholder="e.g. Do you offer used car financing and EMI options?"
                  value={faqForm.question}
                  onChange={(e) => setFaqForm((p) => ({ ...p, question: e.target.value }))}
                  required
                />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold" htmlFor="faq-order">Order</label>
                <input
                  id="faq-order"
                  type="number"
                  className="form-control"
                  value={faqForm.sortOrder}
                  onChange={(e) => setFaqForm((p) => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
                />
              </div>
              <div className="col-12">
                <label className="form-label small fw-semibold" htmlFor="faq-answer">Answer *</label>
                <textarea
                  id="faq-answer"
                  className="form-control"
                  rows="3"
                  placeholder="Write a clear, helpful answer..."
                  value={faqForm.answer}
                  onChange={(e) => setFaqForm((p) => ({ ...p, answer: e.target.value }))}
                  required
                />
              </div>
              <div className="col-12">
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="faq-active"
                    checked={faqForm.isActive}
                    onChange={(e) => setFaqForm((p) => ({ ...p, isActive: e.target.checked }))}
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="faq-active">
                    Visible on website
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <button type="submit" className="btn btn-dark" disabled={faqSaving}>
                {faqSaving ? 'Saving...' : faqForm.id ? 'Update FAQ' : 'Add FAQ'}
              </button>
            </div>
          </form>

          <div className="card border-0 shadow-sm">
            <div className="card-body border-bottom">
              <h2 className="h6 fw-bold mb-0">Homepage FAQs</h2>
              <p className="text-muted small mb-0">Active questions appear in the Frequently Asked Questions section on the Home page.</p>
            </div>
            <div className="list-group list-group-flush">
              {faqLoading ? (
                <div className="p-4 text-center text-muted small">Loading FAQs...</div>
              ) : faqs.length === 0 ? (
                <div className="p-4 text-center text-muted small">No FAQs added yet.</div>
              ) : (
                faqs.map((faq, idx) => (
                  <div key={faq.id || idx} className="list-group-item p-3 d-flex flex-column flex-md-row justify-content-between gap-3 align-items-start">
                    <div>
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <span className="badge bg-light text-dark border">#{faq.sortOrder || idx + 1}</span>
                        <span className="fw-semibold small">{faq.question}</span>
                        <button
                          type="button"
                          onClick={() => handleToggleFaqActive(faq)}
                          className={`badge border-0 ${faq.isActive !== false ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}
                        >
                          {faq.isActive !== false ? 'Active' : 'Hidden'}
                        </button>
                      </div>
                      <p className="text-muted small mb-0">{faq.answer}</p>
                    </div>
                    <div className="d-flex gap-2 flex-shrink-0">
                      <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => handleEditFaq(faq)}>
                        Edit
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleDeleteFaq(faq)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {/* ====================================================================
          SECTION 4: PRIVACY POLICY & LEGAL PAGES
         ==================================================================== */}
      {section === 'legal' && (
        <>
          {message && (
            <div className={`alert alert-${message.type} py-2 small`} role="status">
              {message.text}
            </div>
          )}

          <form onSubmit={handleSaveHeroOrLegal} className="card border-0 shadow-sm p-4">
            <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3">
              <div>
                <h2 className="h6 fw-bold mb-1">Privacy Policy, Terms &amp; Certification Standards</h2>
                <p className="text-muted small mb-0">
                  Live rich-text HTML editor. Format headings, lists, bold text, and links directly while typing or switch to HTML code mode.
                </p>
              </div>
              <div className="d-flex flex-wrap gap-2">
                <a href="#privacy" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">
                  Preview Privacy
                </a>
                <a href="#terms" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">
                  Preview Terms
                </a>
                <a href="#certification" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">
                  Preview Certification
                </a>
              </div>
            </div>

            <div className="mb-4">
              <HtmlRichEditor
                id="legal-privacy"
                label="Privacy Policy"
                value={form.privacyPolicy || ''}
                onChange={(val) => setForm((prev) => ({ ...prev, privacyPolicy: val }))}
                disabled={loading}
                minHeight="220px"
                placeholder="Type and format your privacy policy here..."
                hint="Changes are saved as clean HTML and rendered on the live Privacy Policy page"
              />
            </div>

            <div className="mb-4">
              <HtmlRichEditor
                id="legal-terms"
                label="Terms of Service"
                value={form.termsOfService || ''}
                onChange={(val) => setForm((prev) => ({ ...prev, termsOfService: val }))}
                disabled={loading}
                minHeight="220px"
                placeholder="Type and format your terms of service here..."
                hint="Changes are saved as clean HTML and rendered on the live Terms page"
              />
            </div>

            <div className="mb-4">
              <HtmlRichEditor
                id="legal-certification"
                label="Certification Standards"
                value={form.certificationStandards || ''}
                onChange={(val) => setForm((prev) => ({ ...prev, certificationStandards: val }))}
                disabled={loading}
                minHeight="190px"
                placeholder="Type and format your certification standards here..."
                hint="Changes are saved as clean HTML and rendered on the live Certification page"
              />
            </div>

            <div className="d-flex align-items-center gap-2">
              <button type="submit" className="btn btn-dark" disabled={saving || loading}>
                {saving ? 'Saving...' : 'Save legal pages'}
              </button>
              <span className="text-muted small">
                All changes will be updated live across the website immediately upon saving.
              </span>
            </div>
          </form>
        </>
      )}
    </>
  )
}
