import { z } from 'zod';
import env from '../config/env.js';
import { supabase } from '../db/pool.js';
import agentEngine from '../agent/agent.engine.js';
import {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_TONE,
  TONE_OPTIONS,
  PROMPT_PLACEHOLDERS
} from '../agent/systemPrompt.js';
import {
  DEFAULT_AGENT_SETTINGS,
  getAgentSettings,
  updateAgentSettings,
  renderDealershipPrompt,
  resolveTenantId
} from '../services/agentSettings.service.js';
import {
  BUYING_INTENTS,
  classifyConversations
} from '../services/intentClassifier.service.js';
import {
  timingSafeStringEqual,
  signAdminSessionToken,
  verifyAdminSessionToken,
  extractBearerOrSessionToken,
  checkAuthRateLimit,
  recordAuthFailure,
  clearAuthFailures
} from '../utils/adminAuth.js';
import { fetchInstagramUserProfile } from './instagramWebhook.js';

const toneEnum = (field) => z.enum(Object.keys(TONE_OPTIONS[field]));

const settingsBodySchema = z
  .object({
    tenant_id: z.string().min(1).optional(),
    auto_reply_enabled: z.boolean().optional(),
    system_prompt: z.string().max(20000).nullable().optional(),
    extra_instructions: z.string().max(4000).optional(),
    dos: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    donts: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    tone: z
      .object({
        description: z.string().max(300).optional(),
        formality: toneEnum('formality').optional(),
        reply_length: toneEnum('reply_length').optional(),
        emoji: toneEnum('emoji').optional(),
        language: toneEnum('language').optional()
      })
      .optional(),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: z.number().int().min(50).max(4000).optional()
  })
  .strict();

const listQuerySchema = z.object({
  tenant_id: z.string().min(1).optional(),
  channel: z.string().min(1).optional(),
  buying_intent: z.enum(BUYING_INTENTS).optional(),
  q: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0)
});

const classifyBodySchema = z
  .object({
    tenant_id: z.string().min(1).optional(),
    sessionId: z.string().min(1).optional(),
    force: z.boolean().optional().default(false),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
    model: z.string().min(1).optional()
  })
  .optional()
  .default({});

const patchConversationSchema = z
  .object({
    buying_intent: z.enum(BUYING_INTENTS).optional(),
    status: z.enum(['active', 'handed_off']).optional(),
    intent_summary: z.string().max(300).nullable().optional()
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

const badRequest = (reply, error) =>
  reply.code(400).send({
    error: {
      code: 'BAD_REQUEST',
      message: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')
    }
  });

const tenantFrom = (request) =>
  resolveTenantId(request.query?.tenant_id || request.body?.tenant_id);

const inferChannel = (row, sessionId = '') => {
  if (row?.channel) return row.channel;
  const id = String(sessionId || row?.id || '');
  if (id.startsWith('ig_')) return 'instagram';
  if (id.startsWith('wa_')) return 'whatsapp';
  return 'web';
};

const needsIgProfileLookup = (channel, sessionId, customerName) =>
  channel === 'instagram' &&
  /^ig_\d+$/.test(String(sessionId || '')) &&
  (!customerName || customerName === 'Instagram Customer');

async function resolveInstagramDisplayName(sessionId, currentName) {
  const senderId = String(sessionId).replace(/^ig_/, '');
  const profile = await fetchInstagramUserProfile(senderId);
  if (!profile?.displayName) return currentName || null;
  // Persist back to agent_conversations in background so future reads are instant
  supabase
    .from('agent_conversations')
    .update({ customer_name: profile.displayName })
    .eq('id', sessionId)
    .then(() => {})
    .catch(() => {});
  return profile.displayName;
}

async function settingsPayload(tenantId, settings) {
  return {
    tenant_id: tenantId,
    model: env.AGENT_MODEL,
    settings,
    defaults: {
      ...DEFAULT_AGENT_SETTINGS,
      system_prompt: DEFAULT_SYSTEM_PROMPT,
      tone: DEFAULT_TONE
    },
    tone_options: Object.fromEntries(
      Object.entries(TONE_OPTIONS).map(([field, opts]) => [field, Object.keys(opts)])
    ),
    placeholders: PROMPT_PLACEHOLDERS,
    rendered_prompt: await renderDealershipPrompt(settings)
  };
}

function lastNDaysKeys(n = 14) {
  const days = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

const loginBodySchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1)
});

export async function adminRoutes(fastify) {
  // Public admin auth endpoints (protected by strict per-IP brute-force rate limit & .env credentials)
  fastify.post('/v1/admin/auth/login', async (request, reply) => {
    const ip = request.ip || 'unknown';
    const limit = checkAuthRateLimit(ip);
    if (limit.blocked) {
      reply.header('Retry-After', String(limit.retryAfterSec));
      return reply.code(429).send({
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: `Too many failed attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`
        }
      });
    }

    if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD) {
      return reply.code(503).send({
        error: {
          code: 'AUTH_NOT_CONFIGURED',
          message: 'Admin credentials are not configured in server .env'
        }
      });
    }

    const parsed = loginBodySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return badRequest(reply, parsed.error);
    }

    const userOk = timingSafeStringEqual(
      parsed.data.username.toLowerCase(),
      env.ADMIN_USERNAME.trim().toLowerCase()
    );
    const passOk = timingSafeStringEqual(parsed.data.password, env.ADMIN_PASSWORD);

    if (!userOk || !passOk) {
      recordAuthFailure(ip);
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Invalid username or password' }
      });
    }

    clearAuthFailures(ip);
    const { token, expiresAt } = signAdminSessionToken({ username: env.ADMIN_USERNAME });
    return reply.code(200).send({
      authenticated: true,
      username: env.ADMIN_USERNAME,
      token,
      expiresAt
    });
  });

  fastify.get('/v1/admin/auth/verify', async (request, reply) => {
    const token = extractBearerOrSessionToken(request);
    const payload = verifyAdminSessionToken(token);
    if (!payload) {
      return reply.code(401).send({
        authenticated: false,
        error: { code: 'UNAUTHORIZED', message: 'Invalid or expired admin session' }
      });
    }
    return reply.code(200).send({
      authenticated: true,
      username: payload.sub,
      expiresAt: new Date(payload.exp).toISOString()
    });
  });

  // Admin auth hook (accepts timing-safe x-admin-key, signed HMAC session token, or CRON_SECRET on classify)
  fastify.addHook('preHandler', async (request, reply) => {
    const path = request.url.split('?')[0];
    if (path === '/v1/admin/auth/login' || path === '/v1/admin/auth/verify') {
      return;
    }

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

    const isCronClassify = path === '/v1/admin/conversations/classify';
    if (isCronClassify && env.CRON_SECRET) {
      const authHeader = request.headers.authorization || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cronHeader = request.headers['x-cron-secret'];
      if (
        (typeof cronHeader === 'string' && timingSafeStringEqual(cronHeader, env.CRON_SECRET)) ||
        (bearer && timingSafeStringEqual(bearer, env.CRON_SECRET))
      ) {
        return;
      }
    }

    recordAuthFailure(ip);
    return reply.code(403).send({
      error: { code: 'FORBIDDEN', message: 'Invalid or missing admin credentials' }
    });
  });

  // ---- Agent settings ----

  fastify.get('/v1/admin/agent/settings', async (request) => {
    const tenantId = tenantFrom(request);
    return settingsPayload(tenantId, await getAgentSettings(tenantId));
  });

  fastify.put('/v1/admin/agent/settings', async (request, reply) => {
    const parsed = settingsBodySchema.safeParse(request.body);
    if (!parsed.success) return badRequest(reply, parsed.error);

    const { tenant_id: _ignored, ...patch } = parsed.data;
    const tenantId = tenantFrom(request);
    const settings = await updateAgentSettings(tenantId, patch);
    return settingsPayload(tenantId, settings);
  });

  // Render a draft without saving, so the dashboard can preview the exact prompt.
  fastify.post('/v1/admin/agent/preview', async (request, reply) => {
    const parsed = settingsBodySchema.safeParse(request.body);
    if (!parsed.success) return badRequest(reply, parsed.error);

    const { tenant_id: _ignored, ...draft } = parsed.data;
    const tenantId = tenantFrom(request);
    const current = await getAgentSettings(tenantId);
    const merged = {
      ...current,
      ...draft,
      tone: { ...current.tone, ...(draft.tone || {}) },
      customized: true
    };
    return { rendered_prompt: await renderDealershipPrompt(merged) };
  });

  // ---- Dashboard stats ----

  fastify.get('/v1/admin/stats', async (request) => {
    const tenantId = tenantFrom(request);

    const [{ data: convRows }, { data: msgRows }] = await Promise.all([
      supabase.from('agent_conversations').select('*'),
      supabase.from('agent_messages').select('*')
    ]);

    const convs = Array.isArray(convRows) ? convRows : [];
    const msgs = Array.isArray(msgRows) ? msgRows : [];

    const convById = new Map(convs.map((c) => [c.id, c]));
    const now = Date.now();
    const ms24h = 24 * 60 * 60 * 1000;
    const ms7d = 7 * ms24h;

    const sessionsWithMessages = new Set();
    const active7dSessions = new Set();
    let received = 0;
    let replies = 0;
    let replies24h = 0;
    let totalTokens = 0;
    let totalCostUsd = 0;
    let totalCostInr = 0;

    const dayBuckets = new Map(lastNDaysKeys(14).map((day) => [day, { day, instagram: 0, whatsapp: 0, web: 0 }]));

    for (const m of msgs) {
      sessionsWithMessages.add(m.session_id);
      if (m.user_prompt) received += 1;

      const hasReply = typeof m.assistant_response === 'string' && m.assistant_response.trim().length > 0;
      const ts = m.created_at ? new Date(m.created_at).getTime() : 0;

      if (ts && now - ts <= ms7d) {
        active7dSessions.add(m.session_id);
      }

      if (hasReply) {
        replies += 1;
        if (ts && now - ts <= ms24h) {
          replies24h += 1;
        }
        const dayKey = m.created_at ? new Date(m.created_at).toISOString().slice(0, 10) : null;
        if (dayKey && dayBuckets.has(dayKey)) {
          const ch = inferChannel(convById.get(m.session_id) || m, m.session_id);
          if (ch === 'instagram') {
            dayBuckets.get(dayKey).instagram += 1;
          } else if (ch === 'whatsapp') {
            dayBuckets.get(dayKey).whatsapp += 1;
          } else {
            dayBuckets.get(dayKey).web += 1;
          }
        }
      }

      totalTokens += Number(m.total_tokens) || 0;
      totalCostUsd += Number(m.cost_usd) || 0;
      totalCostInr += Number(m.cost_inr) || 0;
    }

    const handedOff = convs.filter((c) => c.status === 'handed_off').length;

    return {
      tenant_id: tenantId,
      totals: {
        conversations: sessionsWithMessages.size,
        received,
        replies,
        replies_24h: replies24h,
        active_7d: active7dSessions.size,
        handed_off: handedOff
      },
      daily_replies: [...dayBuckets.values()],
      usage: {
        tokens: totalTokens,
        cost_usd: Number(totalCostUsd.toFixed(6)),
        cost_inr: Number(totalCostInr.toFixed(4))
      }
    };
  });

  // ---- Conversations / messages ----

  fastify.get('/v1/admin/conversations', async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query || {});
    if (!parsed.success) return badRequest(reply, parsed.error);
    const { channel, buying_intent, q, limit, offset } = parsed.data;

    const [{ data: convRows, error: convErr }, { data: msgRows, error: msgErr }] = await Promise.all([
      supabase
        .from('agent_conversations')
        .select('*')
        .order('last_message_at', { ascending: false }),
      supabase
        .from('agent_messages')
        .select('*')
        .order('created_at', { ascending: true })
    ]);

    if (convErr && convErr.code !== 'PGRST205') {
      return reply.code(500).send({ error: { code: 'DB_ERROR', message: convErr.message } });
    }
    if (msgErr && msgErr.code !== 'PGRST205') {
      return reply.code(500).send({ error: { code: 'DB_ERROR', message: msgErr.message } });
    }

    const messagesBySession = new Map();
    for (const m of msgRows || []) {
      if (!messagesBySession.has(m.session_id)) {
        messagesBySession.set(m.session_id, []);
      }
      messagesBySession.get(m.session_id).push(m);
    }

    // Include any session present in agent_conversations OR agent_messages
    const convMap = new Map((convRows || []).map((c) => [c.id, c]));
    for (const sid of messagesBySession.keys()) {
      if (!convMap.has(sid)) {
        const first = messagesBySession.get(sid)[0];
        convMap.set(sid, {
          id: sid,
          channel: inferChannel(first, sid),
          status: 'active',
          buying_intent: 'other',
          created_at: first?.created_at || new Date().toISOString()
        });
      }
    }

    const term = q ? q.toLowerCase() : null;
    const threads = [];

    for (const c of convMap.values()) {
      const turns = messagesBySession.get(c.id) || [];
      if (turns.length === 0) continue;

      const resolvedChannel = inferChannel(c, c.id);
      if (channel && resolvedChannel !== channel) continue;

      const resolvedIntent = BUYING_INTENTS.includes(c.buying_intent) ? c.buying_intent : 'other';
      if (buying_intent && resolvedIntent !== buying_intent) continue;

      if (term) {
        const matchesMeta =
          c.id.toLowerCase().includes(term) ||
          (c.customer_name && c.customer_name.toLowerCase().includes(term)) ||
          (c.intent_summary && c.intent_summary.toLowerCase().includes(term));
        const matchesText = turns.some(
          (t) =>
            (t.user_prompt && t.user_prompt.toLowerCase().includes(term)) ||
            (t.assistant_response && t.assistant_response.toLowerCase().includes(term))
        );
        if (!matchesMeta && !matchesText) continue;
      }

      let messageCount = 0;
      let replyCount = 0;
      for (const t of turns) {
        if (t.user_prompt) messageCount += 1;
        if (typeof t.assistant_response === 'string' && t.assistant_response.trim().length > 0) {
          messageCount += 1;
          replyCount += 1;
        }
      }

      const lastTurn = turns[turns.length - 1];
      const lastHasReply =
        typeof lastTurn.assistant_response === 'string' && lastTurn.assistant_response.trim().length > 0;

      threads.push({
        id: c.id,
        channel: resolvedChannel,
        session_id: c.id,
        status: c.status || 'active',
        buying_intent: resolvedIntent,
        intent_summary: c.intent_summary || null,
        intent_classified_at: c.intent_classified_at || null,
        customer_name: c.customer_name || null,
        created_at: c.created_at || turns[0].created_at,
        message_count: messageCount,
        reply_count: replyCount,
        last_at: lastTurn.created_at || c.last_message_at,
        last_role: lastHasReply ? 'assistant' : 'user',
        last_text: lastHasReply ? lastTurn.assistant_response : (lastTurn.user_prompt || '')
      });
    }

    threads.sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime());

    const page = threads.slice(offset, offset + limit);
    await Promise.all(
      page.map(async (t) => {
        if (needsIgProfileLookup(t.channel, t.id, t.customer_name)) {
          t.customer_name = await resolveInstagramDisplayName(t.id, t.customer_name);
        }
      })
    );

    return {
      total: threads.length,
      conversations: page
    };
  });

  fastify.get('/v1/admin/conversations/:id', async (request, reply) => {
    const { id } = request.params;
    if (!id || typeof id !== 'string') {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'Invalid conversation id' } });
    }

    const [{ data: conv }, { data: turns, error: msgErr }] = await Promise.all([
      supabase.from('agent_conversations').select('*').eq('id', id).maybeSingle(),
      supabase
        .from('agent_messages')
        .select('*')
        .eq('session_id', id)
        .order('created_at', { ascending: true })
    ]);

    if (msgErr && msgErr.code !== 'PGRST205') {
      return reply.code(500).send({ error: { code: 'DB_ERROR', message: msgErr.message } });
    }

    const msgList = Array.isArray(turns) ? turns : [];
    if (!conv && msgList.length === 0) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    }

    // Backfill thumbnail URLs for historical turns that only stored id/title/price
    const missingImgIds = new Set();
    for (const m of msgList) {
      for (const car of m.matched_cars || []) {
        if (car?.id && !car.thumbnail_url && !car.image) {
          missingImgIds.add(car.id);
        }
      }
    }

    const carImgMap = new Map();
    if (missingImgIds.size > 0) {
      const { data: cars } = await supabase
        .from('cars')
        .select('id, image')
        .in('id', [...missingImgIds]);
      for (const c of cars || []) {
        if (c.image) carImgMap.set(c.id, c.image);
      }
    }

    const messages = [];
    const toolCalls = [];

    for (const m of msgList) {
      if (m.user_prompt) {
        messages.push({
          id: `${m.id}-u`,
          role: 'user',
          text: m.user_prompt,
          product_cards: [],
          created_at: m.created_at
        });
      }

      if (typeof m.assistant_response === 'string' && m.assistant_response.trim().length > 0) {
        const cards = (Array.isArray(m.matched_cars) ? m.matched_cars : []).map((c) => ({
          id: c.id || c.title,
          title: c.title || 'Vehicle',
          price: c.price ?? null,
          thumbnail_url: c.thumbnail_url || c.image || carImgMap.get(c.id) || null
        }));

        messages.push({
          id: `${m.id}-a`,
          role: 'assistant',
          text: m.assistant_response,
          product_cards: cards,
          created_at: m.created_at
        });
      }

      const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      const results = Array.isArray(m.tool_results) ? m.tool_results : [];
      calls.forEach((tc, idx) => {
        const tr = results[idx];
        toolCalls.push({
          tool_name: tc.tool || tc.name || 'execute_read_only_sql',
          latency_ms: tr?.durationMs ?? null,
          error: tr?.success === false ? (tr.error || 'Tool error') : null,
          created_at: m.created_at
        });
      });
    }

    const resolvedChannel = inferChannel(conv || msgList[0], id);
    let customerName = conv?.customer_name || null;
    if (needsIgProfileLookup(resolvedChannel, id, customerName)) {
      customerName = await resolveInstagramDisplayName(id, customerName);
    }

    const conversation = {
      id,
      channel: resolvedChannel,
      session_id: id,
      status: conv?.status || 'active',
      buying_intent: BUYING_INTENTS.includes(conv?.buying_intent) ? conv.buying_intent : 'other',
      intent_summary: conv?.intent_summary || null,
      intent_classified_at: conv?.intent_classified_at || null,
      customer_name: customerName,
      created_at: conv?.created_at || msgList[0]?.created_at || new Date().toISOString()
    };

    return {
      conversation,
      messages,
      tool_calls: toolCalls
    };
  });

  // Cron-ready endpoint: summarize & classify buying intent across conversations
  fastify.post('/v1/admin/conversations/classify', async (request, reply) => {
    const parsed = classifyBodySchema.safeParse(request.body || {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    try {
      const summary = await classifyConversations(parsed.data);
      return reply.code(200).send(summary);
    } catch (err) {
      return reply.code(500).send({
        error: { code: 'CLASSIFY_FAILED', message: err.message }
      });
    }
  });

  // Manual edit of buying intent / status / summary (e.g. from right-click menu)
  fastify.patch('/v1/admin/conversations/:id', async (request, reply) => {
    const { id } = request.params;
    const parsed = patchConversationSchema.safeParse(request.body || {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    const { data: existing } = await supabase
      .from('agent_conversations')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const patch = {
      updated_at: nowIso
    };
    if (parsed.data.buying_intent !== undefined) {
      patch.buying_intent = parsed.data.buying_intent;
      patch.intent_classified_at = nowIso;
      patch.intent_model = 'manual';
    }
    if (parsed.data.status !== undefined) {
      patch.status = parsed.data.status;
    }
    if (parsed.data.intent_summary !== undefined) {
      patch.intent_summary = parsed.data.intent_summary;
    }

    let data;
    let error;
    if (existing) {
      ({ data, error } = await supabase
        .from('agent_conversations')
        .update(patch)
        .eq('id', id)
        .select()
        .single());
    } else {
      ({ data, error } = await supabase
        .from('agent_conversations')
        .upsert([
          {
            id,
            channel: inferChannel(null, id),
            status: 'active',
            buying_intent: 'other',
            ...patch
          }
        ])
        .select()
        .single());
    }

    if (error) {
      return reply.code(500).send({ error: { code: 'DB_ERROR', message: error.message } });
    }

    return {
      conversation: {
        id: data.id,
        channel: inferChannel(data, data.id),
        session_id: data.id,
        status: data.status || 'active',
        buying_intent: BUYING_INTENTS.includes(data.buying_intent) ? data.buying_intent : 'other',
        intent_summary: data.intent_summary || null,
        intent_classified_at: data.intent_classified_at || null,
        customer_name: data.customer_name || null,
        created_at: data.created_at
      }
    };
  });

  // Delete conversation thread and all its messages/summaries
  fastify.delete('/v1/admin/conversations/:id', async (request, reply) => {
    const { id } = request.params;
    if (!id || typeof id !== 'string') {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'Invalid conversation id' } });
    }

    agentEngine.sessions.delete(id);

    const [msgDel, sumDel, convDel] = await Promise.all([
      supabase.from('agent_messages').delete().eq('session_id', id),
      supabase.from('agent_conversation_summaries').delete().eq('session_id', id),
      supabase.from('agent_conversations').delete().eq('id', id)
    ]);

    const err = [msgDel.error, sumDel.error, convDel.error].find(
      (e) => e && e.code !== 'PGRST205'
    );
    if (err) {
      return reply.code(500).send({ error: { code: 'DB_ERROR', message: err.message } });
    }

    return { deleted: true, id };
  });
}

export default adminRoutes;
