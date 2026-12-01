import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  ADMIN_DASHBOARD_TABS,
  EMPLOYEE_ASSIGNABLE_TABS,
  TAB_ACCESS_PRESETS,
  listStaffAccounts,
  saveStaffAccount,
  removeStaffAccount,
} from '../lib/adminAuth'

const TAB_LABELS_BY_ID = Object.fromEntries(ADMIN_DASHBOARD_TABS.map((t) => [t.id, t.label]))

export default function TeamAccessView({ staffUser, showToast }) {
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingMember, setEditingMember] = useState(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    role: 'employee',
    allowedTabs: ['dashboard', 'inventory', 'bookings'],
    isActive: true,
    password: '',
  })

  const authActor = useMemo(
    () => ({
      sessionToken: staffUser?.sessionToken || null,
      actorEmail: staffUser?.email || null,
    }),
    [staffUser?.sessionToken, staffUser?.email]
  )

  const loadMembers = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const list = await listStaffAccounts(authActor)
      setMembers(list)
    } catch (err) {
      setError(err.message || 'Could not load staff directory from Supabase.')
    } finally {
      setLoading(false)
    }
  }, [authActor])

  useEffect(() => {
    let active = true
    listStaffAccounts(authActor)
      .then((list) => {
        if (active) {
          setMembers(list)
          setError('')
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Could not load staff directory from Supabase.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [authActor])

  const openAddModal = () => {
    setEditingMember(null)
    setFormError('')
    setShowPassword(false)
    setForm({
      fullName: '',
      email: '',
      role: 'employee',
      allowedTabs: ['dashboard', 'inventory', 'bookings'],
      isActive: true,
      password: '',
    })
    setModalOpen(true)
  }

  const openEditModal = (member) => {
    setEditingMember(member)
    setFormError('')
    setShowPassword(false)
    setForm({
      fullName: member.fullName || '',
      email: member.email || '',
      role: member.role === 'admin' ? 'admin' : 'employee',
      allowedTabs: Array.isArray(member.allowedTabs) ? [...member.allowedTabs] : [],
      isActive: member.isActive !== false,
      password: '',
    })
    setModalOpen(true)
  }

  const toggleTab = (tabId) => {
    setForm((prev) => {
      const exists = prev.allowedTabs.includes(tabId)
      return {
        ...prev,
        allowedTabs: exists
          ? prev.allowedTabs.filter((id) => id !== tabId)
          : [...prev.allowedTabs, tabId],
      }
    })
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setFormError('')

    const cleanEmail = form.email.trim().toLowerCase()
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Please enter a valid email address.')
      return
    }
    if (form.password && form.password.length < 6) {
      setFormError('Password must be at least 6 characters (or leave blank for Google Sign-In only).')
      return
    }

    setSaving(true)
    try {
      const saved = await saveStaffAccount({
        email: cleanEmail,
        fullName: form.fullName.trim(),
        role: form.role,
        allowedTabs: form.role === 'admin' ? [] : form.allowedTabs,
        isActive: form.isActive,
        password: form.password,
        ...authActor,
      })

      setMembers((prev) => {
        const idx = prev.findIndex((m) => m.id === saved.id || m.email === saved.email)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = saved
          return next
        }
        return [saved, ...prev]
      })

      setModalOpen(false)
      if (showToast) {
        showToast(
          editingMember
            ? `Updated permissions for ${saved.fullName || saved.email}`
            : `Added ${saved.role} account for ${saved.email}`,
          'success'
        )
      }
    } catch (err) {
      setFormError(err.message || 'Failed to save staff account.')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (member) => {
    if (member.email === staffUser?.email) return
    try {
      const saved = await saveStaffAccount({
        email: member.email,
        fullName: member.fullName,
        role: member.role,
        allowedTabs: member.allowedTabs,
        isActive: !member.isActive,
        password: '',
        ...authActor,
      })
      setMembers((prev) => prev.map((m) => (m.id === saved.id ? saved : m)))
      if (showToast) {
        showToast(
          `${saved.email} ${saved.isActive ? 'activated' : 'deactivated'}.`,
          saved.isActive ? 'success' : 'warning'
        )
      }
    } catch (err) {
      if (showToast) showToast(err.message || 'Could not update status', 'danger')
    }
  }

  const handleRemove = async (member) => {
    if (member.email === staffUser?.email) return
    const label = member.fullName ? `${member.fullName} (${member.email})` : member.email
    if (!window.confirm(`Remove dashboard access for ${label}? Their customer account will remain intact, but they will no longer be able to access the console.`)) {
      return
    }
    try {
      await removeStaffAccount({ userId: member.id, ...authActor })
      setMembers((prev) => prev.filter((m) => m.id !== member.id))
      if (showToast) showToast(`Removed dashboard access for ${member.email}`, 'info')
    } catch (err) {
      if (showToast) showToast(err.message || 'Could not remove staff member', 'danger')
    }
  }

  const adminCount = members.filter((m) => m.role === 'admin').length
  const employeeCount = members.filter((m) => m.role === 'employee').length
  const activeCount = members.filter((m) => m.isActive).length

  return (
    <div className="team-access-view">
      {/* Header */}
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-3 mb-4">
        <div>
          <h1 className="h4 mb-1 fw-bold">Team &amp; Role-Based Access</h1>
          <p className="text-muted small mb-0">
            Add employee accounts and choose exactly which dashboard tabs each employee can open.
          </p>
        </div>
        <div className="d-flex align-items-center gap-2">
          <button
            type="button"
            onClick={loadMembers}
            disabled={loading}
            className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1.5"
          >
            <i className={`bi bi-arrow-repeat ${loading ? 'spin-icon' : ''}`}></i>
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="btn btn-dark btn-sm d-inline-flex align-items-center gap-1.5"
          >
            <i className="bi bi-person-plus"></i>
            <span>Add Employee</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="row g-3 mb-4">
        <div className="col-sm-4">
          <div className="card border-0 shadow-sm p-3 h-100">
            <div className="text-muted small fw-semibold">Administrators</div>
            <div className="h4 fw-bold mb-0 mt-1">{adminCount}</div>
            <div className="text-muted" style={{ fontSize: '11.5px' }}>Full access + manage team</div>
          </div>
        </div>
        <div className="col-sm-4">
          <div className="card border-0 shadow-sm p-3 h-100">
            <div className="text-muted small fw-semibold">Employees</div>
            <div className="h4 fw-bold mb-0 mt-1">{employeeCount}</div>
            <div className="text-muted" style={{ fontSize: '11.5px' }}>Restricted to assigned tabs</div>
          </div>
        </div>
        <div className="col-sm-4">
          <div className="card border-0 shadow-sm p-3 h-100">
            <div className="text-muted small fw-semibold">Active Staff Accounts</div>
            <div className="h4 fw-bold mb-0 mt-1 text-success">{activeCount}</div>
            <div className="text-muted" style={{ fontSize: '11.5px' }}>Verified via Supabase RBAC</div>
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="alert alert-danger d-flex align-items-center gap-2 small mb-4">
          <i className="bi bi-exclamation-triangle-fill"></i>
          <span>{error}</span>
        </div>
      )}

      {/* Staff Directory Table */}
      <div className="card border-0 shadow-sm overflow-hidden">
        <div className="card-header bg-white border-bottom py-3 d-flex justify-content-between align-items-center">
          <span className="fw-bold small">Staff Directory</span>
          <span className="badge bg-light text-dark border">{members.length} Account(s)</span>
        </div>

        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="table-light">
              <tr className="small text-muted text-uppercase" style={{ fontSize: '11px' }}>
                <th className="ps-3">Staff Member</th>
                <th>Role</th>
                <th>Login Method</th>
                <th>Allowed Dashboard Tabs</th>
                <th>Status</th>
                <th className="text-end pe-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="6" className="text-center py-5 text-muted small">
                    Loading staff accounts...
                  </td>
                </tr>
              ) : members.length === 0 ? (
                <tr>
                  <td colSpan="6" className="text-center py-5 text-muted small">
                    No staff accounts found yet. Click <strong>Add Employee</strong> to invite your team.
                  </td>
                </tr>
              ) : (
                members.map((member) => {
                  const isSelf = member.email === staffUser?.email
                  return (
                    <tr key={member.id || member.email}>
                      <td className="ps-3">
                        <div className="fw-semibold small text-dark d-flex align-items-center gap-2">
                          <span>{member.fullName || member.email.split('@')[0]}</span>
                          {isSelf && (
                            <span className="badge bg-dark-subtle text-dark" style={{ fontSize: '10px' }}>
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-muted" style={{ fontSize: '12px' }}>
                          {member.email}
                        </div>
                      </td>

                      <td>
                        {member.role === 'admin' ? (
                          <span className="badge bg-dark text-white">
                            <i className="bi bi-shield-lock me-1"></i>Admin
                          </span>
                        ) : (
                          <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                            <i className="bi bi-person-badge me-1"></i>Employee
                          </span>
                        )}
                      </td>

                      <td>
                        <div className="d-flex flex-wrap gap-1">
                          <span className="badge bg-light text-dark border" style={{ fontSize: '11px' }}>
                            Google SSO
                          </span>
                          {member.hasPassword && (
                            <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '11px' }}>
                              Password Set
                            </span>
                          )}
                        </div>
                      </td>

                      <td style={{ maxWidth: '340px' }}>
                        {member.role === 'admin' ? (
                          <span className="badge bg-secondary-subtle text-secondary">
                            All Tabs + Team &amp; Access
                          </span>
                        ) : member.allowedTabs.length === 0 ? (
                          <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">
                            No tabs assigned
                          </span>
                        ) : (
                          <div className="d-flex flex-wrap gap-1">
                            {member.allowedTabs.map((tabId) => (
                              <span
                                key={tabId}
                                className="badge bg-light text-dark border"
                                style={{ fontSize: '11px', fontWeight: 500 }}
                              >
                                {TAB_LABELS_BY_ID[tabId] || tabId}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td>
                        {member.isActive ? (
                          <span className="badge bg-success-subtle text-success">Active</span>
                        ) : (
                          <span className="badge bg-danger-subtle text-danger">Inactive</span>
                        )}
                      </td>

                      <td className="text-end pe-3">
                        <div className="btn-group btn-group-sm">
                          <button
                            type="button"
                            className="btn btn-outline-dark"
                            onClick={() => openEditModal(member)}
                            title="Edit Role & Tab Permissions"
                          >
                            <i className="bi bi-sliders me-1"></i>Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-secondary"
                            disabled={isSelf}
                            onClick={() => handleToggleActive(member)}
                            title={member.isActive ? 'Deactivate account' : 'Activate account'}
                          >
                            <i className={`bi ${member.isActive ? 'bi-pause-circle' : 'bi-play-circle'}`}></i>
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-danger"
                            disabled={isSelf}
                            onClick={() => handleRemove(member)}
                            title="Remove dashboard access"
                          >
                            <i className="bi bi-trash"></i>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Staff Modal */}
      {modalOpen && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1065 }}
          tabIndex="-1"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <form onSubmit={handleSave} className="modal-content border-0 shadow-lg">
              <div className="modal-header border-bottom">
                <div>
                  <h5 className="modal-title fw-bold mb-0">
                    {editingMember ? 'Edit Staff Access' : 'Add New Employee'}
                  </h5>
                  <small className="text-muted">
                    Configure account credentials and which tabs this person can view.
                  </small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close"
                />
              </div>

              <div className="modal-body p-4">
                {formError && (
                  <div className="alert alert-danger py-2 small mb-3">{formError}</div>
                )}

                <div className="row g-3 mb-3">
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Full Name *</label>
                    <input
                      type="text"
                      required
                      className="form-control form-control-sm"
                      placeholder="e.g. Karthik Raja"
                      value={form.fullName}
                      onChange={(e) => setForm((p) => ({ ...p, fullName: e.target.value }))}
                    />
                  </div>

                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Email Address *</label>
                    <input
                      type="email"
                      required
                      disabled={Boolean(editingMember)}
                      className="form-control form-control-sm"
                      placeholder="employee@harshacars.com"
                      value={form.email}
                      onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    />
                    <div className="form-text" style={{ fontSize: '11px' }}>
                      Works with Google Sign-In automatically for this email.
                    </div>
                  </div>
                </div>

                <div className="row g-3 mb-4">
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Role</label>
                    <select
                      className="form-select form-select-sm"
                      disabled={editingMember?.email === staffUser?.email}
                      value={form.role}
                      onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}
                    >
                      <option value="employee">Employee (Custom Tabs)</option>
                      <option value="admin">Admin (Full Access)</option>
                    </select>
                  </div>

                  <div className="col-md-5">
                    <label className="form-label small fw-semibold">
                      {editingMember ? 'Reset Password (Optional)' : 'Login Password (Optional)'}
                    </label>
                    <div className="input-group input-group-sm">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        className="form-control"
                        placeholder={
                          editingMember
                            ? 'Leave blank to keep existing'
                            : 'Min 6 chars (or leave blank for Google)'
                        }
                        value={form.password}
                        onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn btn-outline-secondary"
                        onClick={() => setShowPassword((v) => !v)}
                        title={showPassword ? 'Hide password' : 'Show password'}
                      >
                        <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`}></i>
                      </button>
                    </div>
                  </div>

                  <div className="col-md-3 d-flex align-items-end">
                    <div className="form-check form-switch mb-1">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="staff-active-switch"
                        disabled={editingMember?.email === staffUser?.email}
                        checked={form.isActive}
                        onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                      />
                      <label className="form-check-label small fw-semibold" htmlFor="staff-active-switch">
                        Account Active
                      </label>
                    </div>
                  </div>
                </div>

                {form.role === 'admin' ? (
                  <div className="alert alert-secondary small mb-0">
                    <i className="bi bi-shield-check me-2"></i>
                    <strong>Administrator role</strong> grants unrestricted access to every dashboard tab, including <strong>Team &amp; Access</strong>.
                  </div>
                ) : (
                  <div className="border rounded-3 p-3 bg-light">
                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                      <div>
                        <div className="fw-bold small">Allowed Dashboard Tabs</div>
                        <div className="text-muted" style={{ fontSize: '11.5px' }}>
                          Select which tabs this employee can view and use ({form.allowedTabs.length} selected).
                        </div>
                      </div>
                      <div className="d-flex flex-wrap gap-1">
                        {TAB_ACCESS_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setForm((p) => ({ ...p, allowedTabs: [...preset.tabs] }))}
                            className="btn btn-outline-secondary btn-sm py-0 px-2"
                            style={{ fontSize: '11px' }}
                          >
                            {preset.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              allowedTabs: EMPLOYEE_ASSIGNABLE_TABS.map((t) => t.id),
                            }))
                          }
                          className="btn btn-outline-dark btn-sm py-0 px-2"
                          style={{ fontSize: '11px' }}
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, allowedTabs: [] }))}
                          className="btn btn-outline-danger btn-sm py-0 px-2"
                          style={{ fontSize: '11px' }}
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="row g-2">
                      {EMPLOYEE_ASSIGNABLE_TABS.map((tab) => {
                        const checked = form.allowedTabs.includes(tab.id)
                        return (
                          <div key={tab.id} className="col-sm-6">
                            <label
                              className={`d-flex align-items-start gap-2.5 p-2.5 rounded-2 border bg-white cursor-pointer h-100 ${
                                checked ? 'border-dark shadow-sm' : 'border-light-subtle'
                              }`}
                              style={{ cursor: 'pointer' }}
                            >
                              <input
                                type="checkbox"
                                className="form-check-input mt-1 flex-shrink-0"
                                checked={checked}
                                onChange={() => toggleTab(tab.id)}
                              />
                              <div className="min-w-0">
                                <div className="fw-semibold small d-flex align-items-center gap-1.5">
                                  <i className={`bi ${tab.icon} text-secondary`}></i>
                                  <span>{tab.label}</span>
                                </div>
                                <div className="text-muted" style={{ fontSize: '11px', lineHeight: 1.35 }}>
                                  {tab.description}
                                </div>
                              </div>
                            </label>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="modal-footer border-top bg-light">
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm"
                  onClick={() => setModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-dark btn-sm px-4" disabled={saving}>
                  {saving ? 'Saving...' : editingMember ? 'Save Changes' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
