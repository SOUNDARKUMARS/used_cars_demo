import crypto from 'crypto';
import env from '../config/env.js';

const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const WINDOW_MS = 1000 * 60 * 15; // 15 minutes
const MAX_FAILURES = 5;
const LOCKOUT_MS = 1000 * 60 * 15; // 15 minutes

const failureTracker = new Map();

function getHmacSecret() {
  return env.ADMIN_SESSION_SECRET || crypto.createHash('sha256').update(`session:${env.ADMIN_API_KEY}`).digest('hex');
}

/**
 * Constant-time string comparison using SHA-256 digests so secret lengths
 * and characters never leak via timing side-channels.
 */
export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return false;
  }
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Issues an HMAC-SHA256 signed admin session token.
 */
export function signAdminSessionToken({ username }) {
  const now = Date.now();
  const payload = {
    sub: String(username || 'admin'),
    role: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getHmacSecret())
    .update(encodedPayload)
    .digest('base64url');
  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt: new Date(payload.exp).toISOString()
  };
}

/**
 * Verifies an HMAC-SHA256 signed admin session token.
 * Returns decoded payload when valid, or null when invalid/expired.
 */
export function verifyAdminSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getHmacSecret())
    .update(encodedPayload)
    .digest('base64url');

  if (!timingSafeStringEqual(signature, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (payload?.role !== 'admin' || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerOrSessionToken(request) {
  const authHeader = request.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const sessionHeader = request.headers['x-admin-session'];
  return typeof sessionHeader === 'string' ? sessionHeader.trim() : '';
}

export function checkAuthRateLimit(ip = 'unknown') {
  const entry = failureTracker.get(ip);
  if (!entry) return { blocked: false, retryAfterSec: 0 };

  const now = Date.now();
  if (entry.lockedUntil && entry.lockedUntil > now) {
    return {
      blocked: true,
      retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000)
    };
  }

  if (now - entry.firstFailureAt > WINDOW_MS) {
    failureTracker.delete(ip);
    return { blocked: false, retryAfterSec: 0 };
  }

  return { blocked: false, retryAfterSec: 0 };
}

export function recordAuthFailure(ip = 'unknown') {
  const now = Date.now();
  const entry = failureTracker.get(ip);
  if (!entry || now - entry.firstFailureAt > WINDOW_MS) {
    failureTracker.set(ip, { count: 1, firstFailureAt: now, lockedUntil: 0 });
    return;
  }

  entry.count += 1;
  if (entry.count >= MAX_FAILURES) {
    entry.lockedUntil = now + LOCKOUT_MS;
  }
}

export function clearAuthFailures(ip = 'unknown') {
  failureTracker.delete(ip);
}

export function resetAllAuthRateLimits() {
  failureTracker.clear();
}

/**
 * Shared Fastify preHandler verifying either a valid x-admin-key or an HMAC-signed admin session token.
 */
export async function requireAdminAuth(request, reply) {
  const ip = request.ip || 'unknown';
  const limit = checkAuthRateLimit(ip);
  if (limit.blocked) {
    reply.header('Retry-After', String(limit.retryAfterSec));
    return reply.code(429).send({
      error: { code: 'TOO_MANY_REQUESTS', message: 'Too many failed auth attempts' }
    });
  }

  const adminKey = request.headers['x-admin-key'];
  if (typeof adminKey === 'string' && timingSafeStringEqual(adminKey, env.ADMIN_API_KEY)) {
    clearAuthFailures(ip);
    return;
  }

  const sessionToken = extractBearerOrSessionToken(request);
  if (sessionToken && verifyAdminSessionToken(sessionToken)) {
    clearAuthFailures(ip);
    return;
  }

  recordAuthFailure(ip);
  return reply.code(403).send({
    error: { code: 'FORBIDDEN', message: 'Invalid or missing admin credentials' }
  });
}

export default {
  timingSafeStringEqual,
  signAdminSessionToken,
  verifyAdminSessionToken,
  extractBearerOrSessionToken,
  checkAuthRateLimit,
  recordAuthFailure,
  clearAuthFailures,
  resetAllAuthRateLimits,
  requireAdminAuth
};
