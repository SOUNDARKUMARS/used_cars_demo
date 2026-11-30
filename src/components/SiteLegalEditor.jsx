import React, { useEffect, useState } from 'react'
import {
  DEFAULT_LEGAL_PAGES,
  fetchLegalPagesFromSupabase,
  saveLegalPageToSupabase,
  deleteLegalPageFromSupabase,
  getCachedLegalPages,
} from '../lib/siteContent'
import HtmlRichEditor from './HtmlRichEditor'

const CORE_SLUGS = new Set(['privacy', 'terms', 'certification'])

export default function SiteLegalEditor() {
  const [pages, setPages] = useState(() => getCachedLegalPages() || DEFAULT_LEGAL_PAGES)
  const [selectedSlug, setSelectedSlug] = useState('privacy')
  const [form, setForm] = useState(() => {
    const initial = (getCachedLegalPages() || DEFAULT_LEGAL_PAGES).find((p) => p.slug === 'privacy')
    return initial || DEFAULT_LEGAL_PAGES[0]
  })
  const [isCreatingNew, setIsCreatingNew] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    let active = true
    fetchLegalPagesFromSupabase()
      .then((rows) => {
        if (!active || !rows.length) return
        setPages(rows)
        const current = rows.find((p) => p.slug === selectedSlug) || rows[0]
        setForm(current)
        setSelectedSlug(current.slug)
      })
      .catch((err) => {
        if (active) {
          setMessage({
            type: 'warning',
            text: err.message || 'Legal pages table not found yet. Run the site content SQL migration first.',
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

  const handleSelectPage = (page) => {
    setIsCreatingNew(false)
    setSelectedSlug(page.slug)
    setForm({ ...page })
    setMessage(null)
  }

  const handleStartNew = () => {
    setIsCreatingNew(true)
    setSelectedSlug('')
    setForm({
      slug: '',
      title: '',
      content: '',
      isActive: true,
      sortOrder: pages.length,
    })
    setMessage(null)
  }

  const handleSave = async (event) => {
    event.preventDefault()
    if (!form.slug.trim() || !form.title.trim()) {
      setMessage({ type: 'danger', text: 'Slug and Title are required.' })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const saved = await saveLegalPageToSupabase(form)
      const fresh = await fetchLegalPagesFromSupabase()
      setPages(fresh)
      setIsCreatingNew(false)
      setSelectedSlug(saved.slug)
      setForm(saved)
      setMessage({ type: 'success', text: `"${saved.title}" saved and live on the website.` })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not save policy page.' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (slug) => {
    if (CORE_SLUGS.has(slug)) return
    if (!window.confirm(`Delete page "${slug}"?`)) return
    setMessage(null)
    try {
      const fresh = await deleteLegalPageFromSupabase(slug)
      setPages(fresh)
      const next = fresh[0] || DEFAULT_LEGAL_PAGES[0]
      setSelectedSlug(next.slug)
      setForm(next)
      setMessage({ type: 'success', text: 'Policy page deleted.' })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not delete page.' })
    }
  }

  return (
    <div>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3">
        <div>
          <h2 className="h6 fw-bold mb-1">Privacy Policy, Terms &amp; Legal Pages</h2>
          <p className="text-muted small mb-0">
            Create and update your Privacy Policy, Terms &amp; Conditions, Certification Standards, or any custom policy page.
          </p>
        </div>
        <button type="button" className="btn btn-dark btn-sm" onClick={handleStartNew} disabled={loading}>
          <i className="bi bi-plus-lg me-1"></i> New Policy Page
        </button>
      </div>

      {message && (
        <div className={`alert alert-${message.type} py-2 small`} role="status">
          {message.text}
        </div>
      )}

      <div className="row g-3">
        <div className="col-md-4">
          <div className="card border-0 shadow-sm">
            <div className="list-group list-group-flush">
              {pages.map((page) => (
                <button
                  key={page.slug}
                  type="button"
                  onClick={() => handleSelectPage(page)}
                  className={`list-group-item list-group-item-action d-flex justify-content-between align-items-center ${
                    !isCreatingNew && selectedSlug === page.slug ? 'active bg-dark border-dark' : ''
                  }`}
                >
                  <div>
                    <div className="fw-semibold small">{page.title}</div>
                    <div
                      className={!isCreatingNew && selectedSlug === page.slug ? 'text-white-50' : 'text-muted'}
                      style={{ fontSize: 11 }}
                    >
                      #{page.slug}
                    </div>
                  </div>
                  <span
                    className={`badge rounded-pill ${
                      page.isActive !== false ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'
                    }`}
                    style={{ fontSize: 10 }}
                  >
                    {page.isActive !== false ? 'Live' : 'Hidden'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="col-md-8">
          <form onSubmit={handleSave} className="card border-0 shadow-sm p-4">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h3 className="h6 fw-bold mb-0">
                {isCreatingNew ? 'Create New Policy Page' : `Edit: ${form.title || form.slug}`}
              </h3>
              {!isCreatingNew && !CORE_SLUGS.has(form.slug) && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger"
                  onClick={() => handleDelete(form.slug)}
                >
                  Delete Page
                </button>
              )}
            </div>

            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label small fw-semibold">Page Title *</label>
                <input
                  className="form-control"
                  placeholder="e.g. Refund Policy"
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  required
                />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">URL Slug *</label>
                <input
                  className="form-control"
                  placeholder="e.g. refund-policy"
                  value={form.slug}
                  disabled={!isCreatingNew}
                  onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
                  required
                />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Order</label>
                <input
                  type="number"
                  className="form-control"
                  value={form.sortOrder ?? 0}
                  onChange={(e) => setForm((p) => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
                />
              </div>
              <div className="col-12">
                <HtmlRichEditor
                  id="site-legal-content"
                  label="Policy Content"
                  value={form.content || ''}
                  onChange={(val) => setForm((p) => ({ ...p, content: val }))}
                  minHeight="280px"
                  placeholder="Write your policy content here. Format text live while typing..."
                  hint="Saved as HTML and rendered on public policy pages"
                />
              </div>
              <div className="col-12">
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="legal-active"
                    checked={form.isActive !== false}
                    onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="legal-active">
                    Published (visible in Footer &amp; direct link)
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-4 d-flex align-items-center justify-content-between">
              <button type="submit" className="btn btn-dark" disabled={saving}>
                {saving ? 'Saving...' : 'Save Policy Page'}
              </button>
              {form.updatedAt && (
                <span className="text-muted small">
                  Last updated: {new Date(form.updatedAt).toLocaleDateString('en-IN')}
                </span>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
