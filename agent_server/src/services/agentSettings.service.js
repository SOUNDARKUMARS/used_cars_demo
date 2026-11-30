import env from '../config/env.js';
import logger from '../utils/logger.js';
import { supabase } from '../db/pool.js';
import { BRAND_NAME, BRAND_TAGLINE } from '../config/constants.js';
import { DEFAULT_TONE, renderSystemPrompt } from '../agent/systemPrompt.js';

const CACHE_TTL_MS = 1000 * 60 * 5; // 5 minutes
const settingsCache = new Map();
let inventorySummaryCache = { value: null, expiresAt: 0 };

export const DEFAULT_TENANT_ID = env.DEFAULT_TENANT_ID || 'harsha_cars';

export const DEFAULT_AGENT_SETTINGS = Object.freeze({
  auto_reply_enabled: true,
  system_prompt: null,
  extra_instructions: '',
  dos: [],
  donts: [],
  tone: DEFAULT_TONE,
  temperature: env.TEMPERATURE,
  max_tokens: env.MAX_TOKENS
});

/**
 * Normalizes incoming tenant IDs so insta_agent_admin works out-of-the-box
 * whether VITE_TENANT_ID is left at its default ('tenant_esan') or set to 'harsha_cars'.
 */
export function resolveTenantId(rawTenantId) {
  const trimmed = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
  if (!trimmed || trimmed === 'tenant_esan' || trimmed === 'default') {
    return DEFAULT_TENANT_ID;
  }
  return trimmed;
}

function normalizeRow(row) {
  if (!row) {
    return {
      ...DEFAULT_AGENT_SETTINGS,
      tone: { ...DEFAULT_TONE },
      customized: false,
      updated_at: null
    };
  }
  return {
    auto_reply_enabled: row.auto_reply_enabled ?? true,
    system_prompt: row.system_prompt || null,
    extra_instructions: row.extra_instructions || '',
    dos: Array.isArray(row.dos) ? row.dos : [],
    donts: Array.isArray(row.donts) ? row.donts : [],
    tone: { ...DEFAULT_TONE, ...(row.tone || {}) },
    temperature: Number(row.temperature ?? DEFAULT_AGENT_SETTINGS.temperature),
    max_tokens: Number(row.max_tokens ?? DEFAULT_AGENT_SETTINGS.max_tokens),
    customized: true,
    updated_at: row.updated_at || null
  };
}

function isMissingTableError(err) {
  return Boolean(
    err &&
      (err.code === 'PGRST205' ||
        err.code === '42P01' ||
        err.message?.includes('does not exist') ||
        err.message?.includes('schema cache'))
  );
}

/**
 * Returns the effective agent settings for the dealership (defaults when none saved).
 */
export async function getAgentSettings(rawTenantId = DEFAULT_TENANT_ID) {
  const tenantId = resolveTenantId(rawTenantId);
  const cached = settingsCache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const { data, error } = await supabase
      .from('agent_settings')
      .select('*')
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        logger.debug('agent_settings table not created yet in Supabase; using defaults');
        return normalizeRow(null);
      }
      logger.warn({ err: error.message, tenantId }, 'Failed to load agent_settings; using defaults');
      return normalizeRow(null);
    }

    const normalized = normalizeRow(data);
    settingsCache.set(tenantId, { value: normalized, expiresAt: Date.now() + CACHE_TTL_MS });
    return normalized;
  } catch (err) {
    logger.warn({ err: err.message, tenantId }, 'Error loading agent_settings; using defaults');
    return normalizeRow(null);
  }
}

/**
 * Persists partial updates to agent_settings in Supabase and refreshes cache immediately.
 */
export async function updateAgentSettings(rawTenantId = DEFAULT_TENANT_ID, patch = {}) {
  const tenantId = resolveTenantId(rawTenantId);
  const current = await getAgentSettings(tenantId);
  const next = {
    ...current,
    ...patch,
    tone: { ...current.tone, ...(patch.tone || {}) }
  };

  const payload = {
    tenant_id: tenantId,
    auto_reply_enabled: Boolean(next.auto_reply_enabled),
    system_prompt: next.system_prompt?.trim() ? next.system_prompt : null,
    extra_instructions: next.extra_instructions || '',
    dos: Array.isArray(next.dos) ? next.dos : [],
    donts: Array.isArray(next.donts) ? next.donts : [],
    tone: next.tone,
    temperature: Number(next.temperature),
    max_tokens: Number(next.max_tokens),
    updated_at: new Date().toISOString()
  };

  const { data, error } = await supabase
    .from('agent_settings')
    .upsert([payload], { onConflict: 'tenant_id' })
    .select()
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      throw new Error('The agent_settings table does not exist in Supabase yet. Run the SQL migration first.');
    }
    throw new Error(`Failed to save agent settings: ${error.message}`);
  }

  const normalized = normalizeRow(data);
  settingsCache.set(tenantId, { value: normalized, expiresAt: Date.now() + CACHE_TTL_MS });
  return normalized;
}

/**
 * Summarizes live available body types & cities from Supabase for the {{categories}} placeholder.
 */
async function getInventoryCategoriesSummary() {
  if (inventorySummaryCache.value && inventorySummaryCache.expiresAt > Date.now()) {
    return inventorySummaryCache.value;
  }

  try {
    const [{ data: cars }, { data: dealers }] = await Promise.all([
      supabase
        .from('cars')
        .select('body_type, fuel')
        .eq('listing_status', 'Available')
        .eq('is_draft', false),
      supabase.from('dealers').select('name, city')
    ]);

    const bodyCounts = new Map();
    for (const c of cars || []) {
      const bt = c.body_type || 'Other';
      bodyCounts.set(bt, (bodyCounts.get(bt) || 0) + 1);
    }

    const lines = [...bodyCounts.entries()].map(([bt, count]) => `- ${bt}: ${count} available`);
    const cities = [...new Set((dealers || []).map((d) => d.city).filter(Boolean))];
    if (cities.length > 0) {
      lines.push(`- Showrooms: ${cities.join(', ')}`);
    }

    const summary = lines.length
      ? lines.join('\n')
      : '- Hatchback, Sedan, SUV, MPV (Tiruppur & Coimbatore)';
    inventorySummaryCache = { value: summary, expiresAt: Date.now() + CACHE_TTL_MS };
    return summary;
  } catch {
    return '- Hatchback, Sedan, SUV, MPV (Tiruppur & Coimbatore)';
  }
}

/**
 * Renders the full system prompt using the given settings (live or draft preview).
 */
export async function renderDealershipPrompt(settings) {
  const categories = await getInventoryCategoriesSummary();
  return renderSystemPrompt({
    company_name: BRAND_NAME,
    company_description: BRAND_TAGLINE,
    tone: DEFAULT_TONE.description,
    categories,
    template: settings?.system_prompt,
    toneSettings: settings?.customized ? settings.tone : null,
    extraInstructions: settings?.extra_instructions,
    dos: settings?.dos,
    donts: settings?.donts
  });
}

export function clearAgentSettingsCache() {
  settingsCache.clear();
  inventorySummaryCache = { value: null, expiresAt: 0 };
}

export default {
  DEFAULT_TENANT_ID,
  DEFAULT_AGENT_SETTINGS,
  resolveTenantId,
  getAgentSettings,
  updateAgentSettings,
  renderDealershipPrompt,
  clearAgentSettingsCache
};
