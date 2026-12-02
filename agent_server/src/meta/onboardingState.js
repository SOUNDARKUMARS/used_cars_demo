import crypto from 'crypto';
import env from '../config/env.js';
import { timingSafeEqualString } from './security.js';

const STATE_TTL_MS = 1000 * 60 * 15;
const pending = new Map();

function sign(encoded) {
  return crypto.createHmac('sha256', env.TOKEN_ENCRYPTION_KEY || 'missing-key').update(encoded).digest('base64url');
}

export function resetOnboardingStates() {
  pending.clear();
}

export function createOnboardingState(ownerUserId) {
  if (!env.TOKEN_ENCRYPTION_KEY) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not configured');
  }
  const nonce = crypto.randomBytes(16).toString('base64url');
  const payload = {
    ownerUserId: String(ownerUserId || ''),
    nonce,
    exp: Date.now() + STATE_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const state = `${encoded}.${sign(encoded)}`;
  pending.set(nonce, { ownerUserId: payload.ownerUserId, exp: payload.exp, used: false });
  return { state, expiresAt: new Date(payload.exp).toISOString() };
}

function readState(state) {
  if (!state || typeof state !== 'string' || !state.includes('.')) return null;
  const [encoded, signature] = state.split('.');
  if (!encoded || !signature || !timingSafeEqualString(signature, sign(encoded))) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload?.nonce || typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Verifies a signed state and consumes it once.
 * Returns { ok, ownerUserId, reason }.
 */
export function consumeOnboardingState(state) {
  const payload = readState(state);
  if (!payload) return { ok: false, ownerUserId: null, reason: 'invalid' };
  const row = pending.get(payload.nonce);
  if (!row || row.used || row.exp <= Date.now()) {
    return { ok: false, ownerUserId: null, reason: 'used_or_expired' };
  }
  row.used = true;
  return { ok: true, ownerUserId: row.ownerUserId, reason: 'state' };
}

/**
 * Hosted Embedded Signup does not document a custom parameter besides OAuth `state`.
 * If Meta drops `state`, bind only when this process has exactly one unused intent.
 */
export function claimSinglePendingOwner() {
  const now = Date.now();
  const open = [...pending.entries()].filter(([, row]) => !row.used && row.exp > now);
  if (open.length !== 1) return { ok: false, ownerUserId: null, reason: open.length === 0 ? 'none' : 'ambiguous' };
  const [nonce, row] = open[0];
  row.used = true;
  pending.set(nonce, row);
  return { ok: true, ownerUserId: row.ownerUserId, reason: 'single_pending' };
}

export function hostedSignupUrl(state) {
  const base = env.META_HOSTED_SIGNUP_URL;
  if (!base) throw new Error('META_HOSTED_SIGNUP_URL is not configured');
  const url = new URL(base);
  url.searchParams.set('state', state);
  return url.toString();
}
