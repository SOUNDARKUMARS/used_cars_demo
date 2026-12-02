import crypto from 'crypto';
import env from '../config/env.js';

const SENSITIVE_QUERY_KEYS = new Set([
  'code',
  'access_token',
  'token',
  'client_secret',
  'signed_request',
  'state'
]);

export function encryptionKey() {
  if (!env.TOKEN_ENCRYPTION_KEY) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not configured');
  }
  return crypto.createHash('sha256').update(env.TOKEN_ENCRYPTION_KEY).digest();
}

export function encryptToken(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

export function decryptToken(encoded) {
  const buf = Buffer.from(String(encoded), 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function timingSafeEqualString(a, b) {
  const left = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const right = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(left, right);
}

export function verifyHubSignature(header, rawBody, secret) {
  const received = String(header || '');
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expected = `sha256=${digest}`;
  return timingSafeEqualString(received, expected);
}

export function redactQuery(query = {}) {
  const out = {};
  for (const [key, raw] of Object.entries(query)) {
    const value = Array.isArray(raw) ? raw.map((item) => String(item)).join(',') : raw == null ? '' : String(raw);
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      out[key] = { redacted: true, length: value.length };
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function graphErrorSummary(body) {
  const err = body?.error || {};
  return {
    message: typeof err.message === 'string' ? err.message.slice(0, 300) : 'Meta request failed',
    code: err.code ?? null,
    error_subcode: err.error_subcode ?? null,
    type: err.type || null
  };
}

export function shouldRetryWithRedirectUri(body) {
  const err = body?.error || {};
  if (Number(err.error_subcode) === 36008) return true;
  return /redirect_uri/i.test(String(err.message || ''));
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}
