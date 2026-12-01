import { supabase } from './supabase'

const STAFF_SESSION_STORAGE_KEY = 'harsha_staff_session_token'
const LEGACY_ADMIN_SESSION_KEY = 'harsha_admin_session_token'
const LEGACY_ADMIN_KEY = 'nova_admin_auth'

export const ADMIN_DASHBOARD_TABS = [
  {
    id: 'dashboard',
    label: 'Overview',
    description: 'KPIs, recent test drives, and revenue summary',
    icon: 'bi-speedometer2',
    adminOnly: false,
  },
  {
    id: 'inventory',
    label: 'Cars Inventory',
    description: 'View, edit, update status, and manage listings',
    icon: 'bi-car-front',
    adminOnly: false,
  },
  {
    id: 'add-car',
    label: 'Add Vehicle',
    description: 'Create and publish new car listings',
    icon: 'bi-plus-circle',
    adminOnly: false,
  },
  {
    id: 'drafts',
    label: 'Drafts Folder',
    description: 'Review and publish saved vehicle drafts',
    icon: 'bi-folder-check',
    adminOnly: false,
  },
  {
    id: 'bookings',
    label: 'Test Drives',
    description: 'Confirm, complete, or manage test drive slots',
    icon: 'bi-calendar-check',
    adminOnly: false,
  },
  {
    id: 'sell-requests',
    label: 'Sell Requests',
    description: 'Inspect and process customer trade-in requests',
    icon: 'bi-tag',
    adminOnly: false,
  },
  {
    id: 'leads',
    label: 'Customer Leads',
    description: 'Manage WhatsApp, callback, and finance leads',
    icon: 'bi-chat-dots',
    adminOnly: false,
  },
  {
    id: 'reminders',
    label: 'Car Reminders',
    description: 'Track customer car alert reminders',
    icon: 'bi-bell',
    adminOnly: false,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    description: 'Buyer search, filter, and demand trends',
    icon: 'bi-graph-up-arrow',
    adminOnly: false,
  },
  {
    id: 'hero',
    label: 'Site Content',
    description: 'Edit hero copy, showroom locations, FAQs, and legal pages',
    icon: 'bi-layout-text-window-reverse',
    adminOnly: false,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Contact numbers, showroom hours, and data tools',
    icon: 'bi-gear',
    adminOnly: false,
  },
  {
    id: 'team',
    label: 'Team & Access',
    description: 'Add employees and control tab permissions (Admin only)',
    icon: 'bi-people',
    adminOnly: true,
  },
]

export const EMPLOYEE_ASSIGNABLE_TABS = ADMIN_DASHBOARD_TABS.filter((t) => !t.adminOnly)

export const TAB_ACCESS_PRESETS = [
  {
    id: 'inventory',
    label: 'Inventory Manager',
    tabs: ['dashboard', 'inventory', 'add-car', 'drafts'],
  },
  {
    id: 'sales',
    label: 'Sales & Leads',
    tabs: ['dashboard', 'inventory', 'bookings', 'sell-requests', 'leads', 'reminders'],
  },
  {
    id: 'content',
    label: 'Content & Analytics',
    tabs: ['dashboard', 'analytics', 'hero'],
  },
]

export function normalizeStaffRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const role = raw.role || 'customer'
  const allowedTabs = Array.isArray(raw.allowedTabs)
    ? raw.allowedTabs.filter((tab) => tab !== 'team')
    : Array.isArray(raw.allowed_tabs)
      ? raw.allowed_tabs.filter((tab) => tab !== 'team')
      : []

  return {
    id: raw.id || null,
    email: String(raw.email || '').trim().toLowerCase(),
    fullName: raw.fullName || raw.full_name || '',
    avatarUrl: raw.avatarUrl || raw.avatar_url || '',
    role,
    allowedTabs,
    isActive: raw.isActive !== undefined ? Boolean(raw.isActive) : raw.is_active !== false,
    hasPassword: Boolean(raw.hasPassword ?? raw.has_password),
    createdBy: raw.createdBy || raw.created_by || 'system',
    lastLoginAt: raw.lastLoginAt || raw.last_login_at || null,
    createdAt: raw.createdAt || raw.created_at || null,
  }
}

export function isStaffRole(role) {
  return role === 'admin' || role === 'employee'
}

export function canStaffAccessTab(staffUser, tabId) {
  if (!staffUser || staffUser.isActive === false) return false
  if (staffUser.role === 'admin') return true
  if (staffUser.role !== 'employee') return false
  if (tabId === 'team') return false

  const allowed = Array.isArray(staffUser.allowedTabs) ? staffUser.allowedTabs : []
  if (tabId === 'edit-car') {
    return allowed.includes('inventory') || allowed.includes('add-car') || allowed.includes('drafts')
  }
  return allowed.includes(tabId)
}

export function getDefaultTabForStaff(staffUser) {
  if (!staffUser || staffUser.isActive === false) return null
  if (staffUser.role === 'admin') return 'dashboard'
  if (staffUser.role !== 'employee') return null

  const allowed = Array.isArray(staffUser.allowedTabs) ? staffUser.allowedTabs : []
  const firstMatch = EMPLOYEE_ASSIGNABLE_TABS.find((t) => allowed.includes(t.id))
  return firstMatch ? firstMatch.id : null
}

export function clearAdminSession() {
  const token = getStoredAdminToken()
  try {
    sessionStorage.removeItem(STAFF_SESSION_STORAGE_KEY)
    sessionStorage.removeItem(LEGACY_ADMIN_SESSION_KEY)
    localStorage.removeItem(LEGACY_ADMIN_KEY)
  } catch {
    // ignore storage errors
  }

  if (token) {
    supabase.rpc('staff_logout', { p_token: token }).catch(() => {})
  }
}

export function getStoredAdminToken() {
  try {
    localStorage.removeItem(LEGACY_ADMIN_KEY)
    sessionStorage.removeItem(LEGACY_ADMIN_SESSION_KEY)
    return sessionStorage.getItem(STAFF_SESSION_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function getAdminSessionHeaders() {
  const token = getStoredAdminToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function loginAdmin({ email, username, password }) {
  const normalizedEmail = String(email || username || '').trim().toLowerCase()
  if (!normalizedEmail || !password) {
    throw new Error('Please enter both your email and password.')
  }

  const { data, error } = await supabase.rpc('staff_login', {
    p_email: normalizedEmail,
    p_password: password,
  })

  if (error) {
    throw new Error(error.message || 'Unable to verify staff credentials.')
  }

  if (!data?.authenticated || !data?.token || !data?.user) {
    throw new Error(data?.error || 'Invalid email or password.')
  }

  try {
    localStorage.removeItem(LEGACY_ADMIN_KEY)
    sessionStorage.removeItem(LEGACY_ADMIN_SESSION_KEY)
    sessionStorage.setItem(STAFF_SESSION_STORAGE_KEY, data.token)
  } catch {
    // ignore storage errors
  }

  return {
    authenticated: true,
    token: data.token,
    expiresAt: data.expiresAt,
    user: normalizeStaffRecord(data.user),
  }
}

export async function verifyAdminSession() {
  const token = getStoredAdminToken()
  if (!token) {
    return { authenticated: false, user: null }
  }

  try {
    const { data, error } = await supabase.rpc('verify_staff_session', {
      p_token: token,
    })

    if (error || !data?.authenticated || !data?.user) {
      clearAdminSession()
      return { authenticated: false, user: null }
    }

    return {
      authenticated: true,
      token,
      expiresAt: data.expiresAt,
      user: normalizeStaffRecord(data.user),
    }
  } catch {
    clearAdminSession()
    return { authenticated: false, user: null }
  }
}

export async function syncGoogleUserToDb(profile) {
  if (!profile?.email || profile?.isGuest) return null
  try {
    const { data, error } = await supabase.rpc('sync_google_user_profile', {
      p_email: profile.email.trim().toLowerCase(),
      p_full_name: profile.name || '',
      p_avatar_url: profile.picture || '',
    })
    if (error) {
      console.warn('[adminAuth] sync_google_user_profile error:', error.message)
      return null
    }
    return normalizeStaffRecord(data)
  } catch (err) {
    console.warn('[adminAuth] syncGoogleUserToDb failed:', err.message)
    return null
  }
}

export async function fetchUserAccessByEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase()
  if (!cleanEmail) return null

  try {
    const { data, error } = await supabase.rpc('get_user_access_by_email', {
      p_email: cleanEmail,
    })
    if (error) {
      console.warn('[adminAuth] get_user_access_by_email error:', error.message)
      return null
    }
    return normalizeStaffRecord(data)
  } catch (err) {
    console.warn('[adminAuth] fetchUserAccessByEmail failed:', err.message)
    return null
  }
}

export async function listStaffAccounts({ sessionToken = null, actorEmail = null } = {}) {
  const token = sessionToken || getStoredAdminToken() || null
  const { data, error } = await supabase.rpc('admin_list_staff', {
    p_session_token: token,
    p_actor_email: actorEmail ? actorEmail.trim().toLowerCase() : null,
  })

  if (error) {
    throw new Error(error.message || 'Failed to load team accounts.')
  }

  return Array.isArray(data) ? data.map(normalizeStaffRecord).filter(Boolean) : []
}

export async function saveStaffAccount({
  email,
  fullName,
  role = 'employee',
  allowedTabs = [],
  isActive = true,
  password = '',
  sessionToken = null,
  actorEmail = null,
}) {
  const token = sessionToken || getStoredAdminToken() || null
  const { data, error } = await supabase.rpc('admin_upsert_employee', {
    p_email: String(email || '').trim().toLowerCase(),
    p_full_name: String(fullName || '').trim(),
    p_role: role,
    p_allowed_tabs: role === 'admin' ? [] : allowedTabs.filter((t) => t !== 'team'),
    p_is_active: Boolean(isActive),
    p_password: password && password.trim() ? password : null,
    p_session_token: token,
    p_actor_email: actorEmail ? actorEmail.trim().toLowerCase() : null,
  })

  if (error) {
    throw new Error(error.message || 'Failed to save staff account.')
  }

  return normalizeStaffRecord(data)
}

export async function removeStaffAccount({ userId, sessionToken = null, actorEmail = null }) {
  const token = sessionToken || getStoredAdminToken() || null
  const { error } = await supabase.rpc('admin_delete_staff', {
    p_user_id: userId,
    p_session_token: token,
    p_actor_email: actorEmail ? actorEmail.trim().toLowerCase() : null,
  })

  if (error) {
    throw new Error(error.message || 'Failed to remove staff account.')
  }

  return true
}
