import { getAgentApiUrl } from './agentApi';

const ADMIN_SESSION_STORAGE_KEY = 'harsha_admin_session_token';
const LEGACY_ADMIN_KEY = 'nova_admin_auth';

function getAdminAuthBase() {
  const agentApi = getAgentApiUrl().replace(/\/+$/, '');
  return agentApi.replace(/\/api\/v1\/agent\/?$/, '');
}

export function clearAdminSession() {
  try {
    sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    localStorage.removeItem(LEGACY_ADMIN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getStoredAdminToken() {
  try {
    localStorage.removeItem(LEGACY_ADMIN_KEY);
    return sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function getAdminSessionHeaders() {
  const token = getStoredAdminToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function loginAdmin({ username, password }) {
  const base = getAdminAuthBase();
  let res;
  try {
    res = await fetch(`${base}/v1/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
  } catch {
    throw new Error('Authentication server is unreachable. Please verify the agent server is running.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.token) {
    throw new Error(data?.error?.message || 'Invalid admin credentials.');
  }

  try {
    localStorage.removeItem(LEGACY_ADMIN_KEY);
    sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, data.token);
  } catch {
    // ignore storage errors
  }

  return data;
}

export async function verifyAdminSession() {
  const token = getStoredAdminToken();
  if (!token) {
    return { authenticated: false };
  }

  const base = getAdminAuthBase();
  try {
    const res = await fetch(`${base}/v1/admin/auth/verify`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok) {
      clearAdminSession();
      return { authenticated: false };
    }

    const data = await res.json().catch(() => ({}));
    if (!data?.authenticated) {
      clearAdminSession();
      return { authenticated: false };
    }
    return data;
  } catch {
    clearAdminSession();
    return { authenticated: false };
  }
}
