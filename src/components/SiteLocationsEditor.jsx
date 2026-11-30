import React, { useEffect, useState } from 'react'
import {
  DEFAULT_SHOP_LOCATIONS,
  fetchShopLocationsFromSupabase,
  saveShopLocationToSupabase,
  deleteShopLocationFromSupabase,
  getCachedShopLocations,
} from '../lib/siteContent'

const EMPTY_LOCATION = {
  id: null,
  name: '',
  city: '',
  address: '',
  mapsUrl: '',
  phone: '',
  hours: 'Open today till 8:30 PM',
  isPrimary: false,
  isActive: true,
  sortOrder: 0,
}

export default function SiteLocationsEditor() {
  const [locations, setLocations] = useState(() => getCachedShopLocations() || DEFAULT_SHOP_LOCATIONS)
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    let active = true
    fetchShopLocationsFromSupabase()
      .then((rows) => {
        if (active) setLocations(rows)
      })
      .catch((err) => {
        if (active) {
          setMessage({
            type: 'warning',
            text: err.message || 'Shop locations table not found yet. Run the site content SQL migration first.',
          })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const startAdd = () => {
    setMessage(null)
    setEditing({
      ...EMPTY_LOCATION,
      sortOrder: locations.length,
      isPrimary: locations.length === 0,
    })
  }

  const startEdit = (loc) => {
    setMessage(null)
    setEditing({ ...loc })
  }

  const handleSave = async (event) => {
    event.preventDefault()
    if (!editing) return
    if (!editing.name.trim() || !editing.mapsUrl.trim()) {
      setMessage({ type: 'danger', text: 'Location name and Google Maps link are required.' })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      await saveShopLocationToSupabase(editing)
      const fresh = await fetchShopLocationsFromSupabase()
      setLocations(fresh)
      setEditing(null)
      setMessage({ type: 'success', text: 'Shop location saved and live on the website.' })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not save location.' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (loc) => {
    if (!window.confirm(`Delete "${loc.name}"?`)) return
    setMessage(null)
    try {
      const fresh = await deleteShopLocationFromSupabase(loc.id)
      setLocations(fresh)
      if (editing?.id === loc.id) setEditing(null)
      setMessage({ type: 'success', text: 'Shop location removed.' })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not delete location.' })
    }
  }

  return (
    <div>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3">
        <div>
          <h2 className="h6 fw-bold mb-1">Shop &amp; Showroom Locations</h2>
          <p className="text-muted small mb-0">
            Add as many showroom hubs as you want with Google Maps links. Active locations appear on the Home page and Footer.
          </p>
        </div>
        <button type="button" className="btn btn-dark btn-sm" onClick={startAdd} disabled={loading}>
          <i className="bi bi-plus-lg me-1"></i> Add Location
        </button>
      </div>

      {message && (
        <div className={`alert alert-${message.type} py-2 small`} role="status">
          {message.text}
        </div>
      )}

      {editing && (
        <form onSubmit={handleSave} className="card border-0 shadow-sm p-4 mb-4">
          <div className="d-flex justify-content-between align-items-center mb-3">
            <h3 className="h6 fw-bold mb-0">{editing.id ? 'Edit Location' : 'New Shop Location'}</h3>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Showroom / Hub Name *</label>
              <input
                className="form-control"
                placeholder="e.g. Harsha cars Tiruppur Mega Showroom"
                value={editing.name}
                onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))}
                required
              />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">City / Area</label>
              <input
                className="form-control"
                placeholder="e.g. Tiruppur"
                value={editing.city}
                onChange={(e) => setEditing((p) => ({ ...p, city: e.target.value }))}
              />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Google Maps URL *</label>
              <div className="input-group">
                <input
                  type="url"
                  className="form-control"
                  placeholder="https://maps.app.goo.gl/N1oKy4xpe2u2SUHu5"
                  value={editing.mapsUrl}
                  onChange={(e) => setEditing((p) => ({ ...p, mapsUrl: e.target.value }))}
                  required
                />
                {editing.mapsUrl && (
                  <a
                    href={editing.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-outline-secondary"
                  >
                    Test Link <i className="bi bi-box-arrow-up-right ms-1"></i>
                  </a>
                )}
              </div>
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Full Address</label>
              <input
                className="form-control"
                placeholder="Street, Landmark, City, PIN"
                value={editing.address}
                onChange={(e) => setEditing((p) => ({ ...p, address: e.target.value }))}
              />
            </div>
            <div className="col-md-5">
              <label className="form-label small fw-semibold">Phone Number</label>
              <input
                className="form-control"
                placeholder="+91 94882 12044"
                value={editing.phone}
                onChange={(e) => setEditing((p) => ({ ...p, phone: e.target.value }))}
              />
            </div>
            <div className="col-md-5">
              <label className="form-label small fw-semibold">Opening Hours</label>
              <input
                className="form-control"
                placeholder="Open today till 8:30 PM"
                value={editing.hours}
                onChange={(e) => setEditing((p) => ({ ...p, hours: e.target.value }))}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Order</label>
              <input
                type="number"
                className="form-control"
                value={editing.sortOrder}
                onChange={(e) => setEditing((p) => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="col-12 d-flex flex-wrap gap-4 pt-1">
              <div className="form-check form-switch">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="loc-primary"
                  checked={Boolean(editing.isPrimary)}
                  onChange={(e) => setEditing((p) => ({ ...p, isPrimary: e.target.checked }))}
                />
                <label className="form-check-label small fw-semibold" htmlFor="loc-primary">
                  Primary / Flagship Hub
                </label>
              </div>
              <div className="form-check form-switch">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="loc-active"
                  checked={editing.isActive !== false}
                  onChange={(e) => setEditing((p) => ({ ...p, isActive: e.target.checked }))}
                />
                <label className="form-check-label small fw-semibold" htmlFor="loc-active">
                  Visible on Website
                </label>
              </div>
            </div>
          </div>
          <div className="mt-4 d-flex gap-2">
            <button type="submit" className="btn btn-dark" disabled={saving}>
              {saving ? 'Saving...' : 'Save Location'}
            </button>
            <button type="button" className="btn btn-light border" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="table-light">
              <tr>
                <th>Showroom</th>
                <th>Address &amp; Contact</th>
                <th>Maps Link</th>
                <th>Status</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {locations.length === 0 ? (
                <tr>
                  <td colSpan="5" className="text-center text-muted py-4">
                    No shop locations added yet. Click &ldquo;Add Location&rdquo; to add one.
                  </td>
                </tr>
              ) : (
                locations.map((loc) => (
                  <tr key={loc.id || loc.name}>
                    <td>
                      <div className="fw-semibold small">
                        {loc.name}
                        {loc.isPrimary && (
                          <span className="badge bg-dark ms-2" style={{ fontSize: 10 }}>
                            Primary
                          </span>
                        )}
                      </div>
                      {loc.city && <div className="text-muted small">{loc.city}</div>}
                    </td>
                    <td className="small">
                      <div>{loc.address || '—'}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {[loc.phone, loc.hours].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="small">
                      {loc.mapsUrl ? (
                        <a
                          href={loc.mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-decoration-none fw-semibold"
                        >
                          Open Map <i className="bi bi-box-arrow-up-right ms-1"></i>
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="small">
                      <span
                        className={`badge rounded-pill ${
                          loc.isActive !== false
                            ? 'bg-success-subtle text-success border border-success-subtle'
                            : 'bg-secondary-subtle text-secondary'
                        }`}
                      >
                        {loc.isActive !== false ? 'Active' : 'Hidden'}
                      </span>
                    </td>
                    <td className="text-end text-nowrap">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-dark me-2"
                        onClick={() => startEdit(loc)}
                      >
                        Edit
                      </button>
                      {!String(loc.id || '').startsWith('default-') && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-danger"
                          onClick={() => handleDelete(loc)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
