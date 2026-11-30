import React, { useEffect, useState } from 'react'
import {
  DEFAULT_SITE_FAQS,
  fetchFaqsFromSupabase,
  saveFaqToSupabase,
  deleteFaqFromSupabase,
  getCachedFaqs,
} from '../lib/siteContent'

const EMPTY_FAQ = {
  id: null,
  question: '',
  answer: '',
  category: 'General',
  isActive: true,
  sortOrder: 0,
}

export default function SiteFaqsEditor() {
  const [faqs, setFaqs] = useState(() => getCachedFaqs() || DEFAULT_SITE_FAQS)
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    let active = true
    fetchFaqsFromSupabase()
      .then((rows) => {
        if (active) setFaqs(rows)
      })
      .catch((err) => {
        if (active) {
          setMessage({
            type: 'warning',
            text: err.message || 'FAQs table not found yet. Run the site content SQL migration first.',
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
    setEditing({ ...EMPTY_FAQ, sortOrder: faqs.length })
  }

  const handleSave = async (event) => {
    event.preventDefault()
    if (!editing) return
    if (!editing.question.trim() || !editing.answer.trim()) {
      setMessage({ type: 'danger', text: 'Question and answer are both required.' })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      await saveFaqToSupabase(editing)
      const fresh = await fetchFaqsFromSupabase()
      setFaqs(fresh)
      setEditing(null)
      setMessage({ type: 'success', text: 'FAQ saved and live on the website.' })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not save FAQ.' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (faq) => {
    if (!window.confirm(`Delete FAQ: "${faq.question}"?`)) return
    setMessage(null)
    try {
      const fresh = await deleteFaqFromSupabase(faq.id)
      setFaqs(fresh)
      if (editing?.id === faq.id) setEditing(null)
      setMessage({ type: 'success', text: 'FAQ deleted.' })
    } catch (err) {
      setMessage({ type: 'danger', text: err.message || 'Could not delete FAQ.' })
    }
  }

  return (
    <div>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3">
        <div>
          <h2 className="h6 fw-bold mb-1">Frequently Asked Questions (FAQs)</h2>
          <p className="text-muted small mb-0">
            Create, update, or hide FAQs shown on the Home page.
          </p>
        </div>
        <button type="button" className="btn btn-dark btn-sm" onClick={startAdd} disabled={loading}>
          <i className="bi bi-plus-lg me-1"></i> Add FAQ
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
            <h3 className="h6 fw-bold mb-0">{editing.id ? 'Edit FAQ' : 'New FAQ'}</h3>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
          <div className="row g-3">
            <div className="col-md-8">
              <label className="form-label small fw-semibold">Question *</label>
              <input
                className="form-control"
                placeholder="e.g. Do you offer warranty on used cars?"
                value={editing.question}
                onChange={(e) => setEditing((p) => ({ ...p, question: e.target.value }))}
                required
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Category</label>
              <input
                className="form-control"
                placeholder="General"
                value={editing.category}
                onChange={(e) => setEditing((p) => ({ ...p, category: e.target.value }))}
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
            <div className="col-12">
              <label className="form-label small fw-semibold">Answer *</label>
              <textarea
                className="form-control"
                rows="3"
                placeholder="Write a clear, helpful answer..."
                value={editing.answer}
                onChange={(e) => setEditing((p) => ({ ...p, answer: e.target.value }))}
                required
              />
            </div>
            <div className="col-12">
              <div className="form-check form-switch">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="faq-active"
                  checked={editing.isActive !== false}
                  onChange={(e) => setEditing((p) => ({ ...p, isActive: e.target.checked }))}
                />
                <label className="form-check-label small fw-semibold" htmlFor="faq-active">
                  Visible on Home Page
                </label>
              </div>
            </div>
          </div>
          <div className="mt-4 d-flex gap-2">
            <button type="submit" className="btn btn-dark" disabled={saving}>
              {saving ? 'Saving...' : 'Save FAQ'}
            </button>
            <button type="button" className="btn btn-light border" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="list-group list-group-flush">
          {faqs.length === 0 ? (
            <div className="p-4 text-center text-muted small">
              No FAQs yet. Click &ldquo;Add FAQ&rdquo; to create your first question.
            </div>
          ) : (
            faqs.map((faq) => (
              <div key={faq.id || faq.question} className="list-group-item p-3">
                <div className="d-flex flex-column flex-md-row justify-content-between align-items-start gap-2">
                  <div>
                    <div className="d-flex align-items-center gap-2 mb-1">
                      <span className="fw-semibold small">{faq.question}</span>
                      <span className="badge bg-light text-dark border" style={{ fontSize: 10 }}>
                        {faq.category || 'General'}
                      </span>
                      <span
                        className={`badge rounded-pill ${
                          faq.isActive !== false
                            ? 'bg-success-subtle text-success border border-success-subtle'
                            : 'bg-secondary-subtle text-secondary'
                        }`}
                        style={{ fontSize: 10 }}
                      >
                        {faq.isActive !== false ? 'Active' : 'Hidden'}
                      </span>
                    </div>
                    <p className="text-muted small mb-0">{faq.answer}</p>
                  </div>
                  <div className="d-flex gap-2 flex-shrink-0">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-dark"
                      onClick={() => setEditing({ ...faq })}
                    >
                      Edit
                    </button>
                    {!String(faq.id || '').startsWith('default-') && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        onClick={() => handleDelete(faq)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
