import env from '../config/env.js';
import logger from '../utils/logger.js';
import { graphErrorSummary, shouldRetryWithRedirectUri } from './security.js';

export const GRAPH_VERSION = 'v21.0';

export class MetaGraphError extends Error {
  constructor(summary, status = 502) {
    super(summary?.message || 'Meta request failed');
    this.summary = summary || {};
    this.status = status;
  }
}

function graphUrl(path, params) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${path.replace(/^\//, '')}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value != null && value !== '') url.searchParams.set(key, String(value));
  }
  return url;
}

async function graphRequest(url, { token, method = 'GET', body, fetchImpl = fetch } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  const res = await fetchImpl(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    throw new MetaGraphError(graphErrorSummary(json), res.status || 502);
  }
  return json;
}

async function requestToken({ code, redirectUri, fetchImpl }) {
  const params = {
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    code
  };
  if (redirectUri) params.redirect_uri = redirectUri;
  const url = graphUrl('oauth/access_token', params);
  const res = await fetchImpl(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error || !json.access_token) {
    return { ok: false, error: json.error ? json : { error: { message: 'Token exchange failed', code: res.status } } };
  }
  return { ok: true, token: json.access_token };
}

export async function exchangeCodeForToken(code, { fetchImpl = fetch, redirectUri = env.META_REDIRECT_URI } = {}) {
  if (!env.META_APP_ID || !env.META_APP_SECRET) {
    throw new MetaGraphError({ message: 'Meta app credentials are not configured' }, 503);
  }
  const first = await requestToken({ code, fetchImpl });
  if (first.ok) return first.token;
  if (shouldRetryWithRedirectUri(first.error) && redirectUri) {
    logger.info({ error_subcode: first.error?.error?.error_subcode || null }, 'retrying token exchange with redirect_uri');
    const second = await requestToken({ code, redirectUri, fetchImpl });
    if (second.ok) return second.token;
    throw new MetaGraphError(graphErrorSummary(second.error));
  }
  throw new MetaGraphError(graphErrorSummary(first.error));
}

function wabaIdsFromDebug(debugJson) {
  const scopes = debugJson?.data?.granular_scopes || [];
  const ids = [];
  for (const scope of scopes) {
    if (scope?.scope !== 'whatsapp_business_management') continue;
    for (const id of scope.target_ids || []) ids.push(String(id));
  }
  return [...new Set(ids)];
}

/**
 * Resolves WABA and phone number ids.
 * Redirect query wins when both ids are present.
 * Otherwise: GET /debug_token (app token) then GET /{waba-id}/phone_numbers
 * and GET /{waba-id}?fields=owner_business_info.
 */
export async function discoverAssets(businessToken, hints = {}, { fetchImpl = fetch } = {}) {
  const hintedWaba = hints.wabaId || '';
  const hintedPhone = hints.phoneNumberId || '';
  const hintedBusiness = hints.businessId || '';
  const hintedDisplay = hints.displayPhoneNumber || '';

  if (hintedWaba && hintedPhone) {
    const businessId = hintedBusiness || (await ownerBusinessId(hintedWaba, businessToken, fetchImpl));
    return [{
      wabaId: hintedWaba,
      phoneNumberId: hintedPhone,
      businessId,
      displayPhoneNumber: hintedDisplay,
      source: 'redirect query'
    }];
  }

  const appToken = `${env.META_APP_ID}|${env.META_APP_SECRET}`;
  const debug = await graphRequest(graphUrl('debug_token', { input_token: businessToken }), {
    token: appToken,
    fetchImpl
  });
  const wabaIds = hintedWaba ? [hintedWaba] : wabaIdsFromDebug(debug);
  if (wabaIds.length === 0) {
    throw new MetaGraphError({ message: 'Graph debug_token did not include a WhatsApp business account id' });
  }

  const assets = [];
  for (const wabaId of wabaIds) {
    const phones = await graphRequest(graphUrl(`${wabaId}/phone_numbers`, {
      fields: 'id,display_phone_number,verified_name'
    }), { token: businessToken, fetchImpl });
    const businessId = hintedBusiness || (await ownerBusinessId(wabaId, businessToken, fetchImpl));
    const rows = Array.isArray(phones.data) ? phones.data : [];
    for (const phone of rows) {
      if (hintedPhone && String(phone.id) !== hintedPhone) continue;
      assets.push({
        wabaId,
        phoneNumberId: String(phone.id),
        businessId,
        displayPhoneNumber: phone.display_phone_number || hintedDisplay || '',
        source: 'GET /debug_token granular_scopes whatsapp_business_management.target_ids, then GET /{waba-id}/phone_numbers'
      });
    }
  }

  if (assets.length === 0) {
    throw new MetaGraphError({ message: 'No phone numbers were returned for the WhatsApp business account' });
  }
  return assets;
}

async function ownerBusinessId(wabaId, businessToken, fetchImpl) {
  try {
    const json = await graphRequest(graphUrl(wabaId, { fields: 'owner_business_info' }), {
      token: businessToken,
      fetchImpl
    });
    return json?.owner_business_info?.id ? String(json.owner_business_info.id) : '';
  } catch (err) {
    logger.info({ wabaId, message: err.message }, 'owner_business_info lookup failed');
    return '';
  }
}

export async function subscribeApp(wabaId, businessToken, { fetchImpl = fetch } = {}) {
  return graphRequest(graphUrl(`${wabaId}/subscribed_apps`), {
    token: businessToken,
    method: 'POST',
    fetchImpl
  });
}

export async function sendText(tenant, to, body, { fetchImpl = fetch, token } = {}) {
  const accessToken = token;
  if (!accessToken) throw new MetaGraphError({ message: 'Missing business token' }, 500);
  return graphRequest(graphUrl(`${tenant.phone_number_id}/messages`), {
    token: accessToken,
    method: 'POST',
    fetchImpl,
    body: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { body }
    }
  });
}
