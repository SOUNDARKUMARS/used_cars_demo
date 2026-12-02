import { supabase } from '../db/pool.js';
import logger from '../utils/logger.js';
import { decryptToken, encryptToken } from './security.js';

const PUBLIC_COLUMNS = 'id, owner_user_id, waba_id, phone_number_id, business_id, display_phone_number, status, created_at, updated_at';

function cleanDbError(error) {
  const message = error?.message || 'Could not save the tenant';
  if (/wa_tenants|schema cache|does not exist/i.test(message)) {
    return 'Tenant table is missing. Run agent_server/db/migrations/001_wa_tenants.sql in the Supabase SQL editor.';
  }
  if (/row-level security|permission denied|42501/i.test(message)) {
    return 'The server cannot write tenants. Set SUPABASE_SERVICE_ROLE_KEY. The anon key is blocked by row level security.';
  }
  return 'Could not save the tenant';
}

export async function upsertTenant({
  ownerUserId,
  wabaId,
  phoneNumberId,
  businessId,
  displayPhoneNumber,
  businessToken,
  status = 'active'
}) {
  const row = {
    owner_user_id: ownerUserId || null,
    waba_id: wabaId,
    phone_number_id: phoneNumberId,
    business_id: businessId || null,
    display_phone_number: displayPhoneNumber || null,
    token_ciphertext: encryptToken(businessToken),
    status,
    updated_at: new Date().toISOString()
  };
  const { data, error } = await supabase
    .from('wa_tenants')
    .upsert(row, { onConflict: 'phone_number_id' })
    .select(PUBLIC_COLUMNS)
    .single();
  if (error) {
    logger.error({ code: error.code, message: error.message }, 'tenant upsert failed');
    throw new Error(cleanDbError(error));
  }
  return data;
}

export async function listTenants() {
  const { data, error } = await supabase
    .from('wa_tenants')
    .select(PUBLIC_COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw new Error(cleanDbError(error));
  return data || [];
}

export async function findTenantByPhoneNumberId(phoneNumberId) {
  const { data, error } = await supabase
    .from('wa_tenants')
    .select(`${PUBLIC_COLUMNS}, token_ciphertext`)
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle();
  if (error) {
    logger.error({ code: error.code, message: error.message }, 'tenant lookup failed');
    return null;
  }
  if (!data) return null;
  let businessToken = '';
  try {
    businessToken = decryptToken(data.token_ciphertext);
  } catch (err) {
    logger.error({ phoneNumberId, message: err.message }, 'tenant token decrypt failed');
  }
  const { token_ciphertext, ...tenant } = data;
  return { ...tenant, businessToken };
}

const seenMessageIds = new Set();

export function resetSeenMessages() {
  seenMessageIds.clear();
}

export async function recordEventOnce({ phoneNumberId, tenantId, field, messageId, payload }) {
  if (messageId && seenMessageIds.has(messageId)) return false;
  const { error } = await supabase.from('wa_webhook_events').insert({
    tenant_id: tenantId || null,
    phone_number_id: phoneNumberId || null,
    field,
    message_id: messageId || null,
    payload
  });
  if (error) {
    if (error.code === '23505') {
      if (messageId) seenMessageIds.add(messageId);
      return false;
    }
    logger.error({ code: error.code, message: error.message, field }, 'webhook event insert failed');
    if (messageId && seenMessageIds.has(messageId)) return false;
  }
  if (messageId) seenMessageIds.add(messageId);
  return true;
}
