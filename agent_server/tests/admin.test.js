import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import env from '../src/config/env.js';
import { supabase } from '../src/db/pool.js';
import agentEngine from '../src/agent/agent.engine.js';
import {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_TONE,
  renderSystemPrompt
} from '../src/agent/systemPrompt.js';
import {
  extractLeakedToolCalls,
  sanitizeAgentText,
  looksLikeToolLeak
} from '../src/agent/dsmlParser.js';
import { classifyConversations } from '../src/services/intentClassifier.service.js';
import { resetAllAuthRateLimits } from '../src/utils/adminAuth.js';
import {
  clearAgentSettingsCache,
  resolveTenantId,
  updateAgentSettings
} from '../src/services/agentSettings.service.js';

/**
 * Lightweight in-memory mock for the Supabase JS query builder used by
 * agent_settings, agent_conversations, agent_messages, cars, and dealers.
 */
function createSupabaseMock(tables) {
  return (tableName) => {
    const rows = tables[tableName] || [];
    const state = {
      filters: [],
      inFilter: null,
      orderBy: null,
      limitCount: null,
      singleMode: null,
      op: 'select',
      payload: null
    };

    const applyFilters = (list) => {
      let out = list.filter((r) => state.filters.every(([k, v]) => r[k] === v));
      if (state.inFilter) {
        const [col, vals] = state.inFilter;
        out = out.filter((r) => vals.includes(r[col]));
      }
      if (state.orderBy) {
        const [col, asc] = state.orderBy;
        out = [...out].sort((a, b) => {
          const av = a[col] || '';
          const bv = b[col] || '';
          return asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });
      }
      if (state.limitCount != null) {
        out = out.slice(0, state.limitCount);
      }
      return out;
    };

    const exec = async () => {
      if (state.op === 'select') {
        const matched = applyFilters(rows);
        if (state.singleMode === 'maybeSingle') return { data: matched[0] || null, error: null };
        if (state.singleMode === 'single') {
          return matched[0]
            ? { data: matched[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        return { data: matched, error: null };
      }

      if (state.op === 'insert') {
        const inserted = state.payload.map((item, idx) => ({
          id: item.id || `msg-${rows.length + idx + 1}`,
          created_at: item.created_at || new Date().toISOString(),
          ...item
        }));
        rows.push(...inserted);
        if (state.singleMode) return { data: inserted[0], error: null };
        return { data: inserted, error: null };
      }

      if (state.op === 'upsert') {
        const keyCol = tableName === 'agent_settings' ? 'tenant_id' : 'id';
        const out = [];
        for (const item of state.payload) {
          const idx = rows.findIndex((r) => r[keyCol] === item[keyCol]);
          const merged = idx >= 0 ? { ...rows[idx], ...item } : { created_at: new Date().toISOString(), ...item };
          if (idx >= 0) rows[idx] = merged;
          else rows.push(merged);
          out.push(merged);
        }
        if (state.singleMode) return { data: out[0], error: null };
        return { data: out, error: null };
      }

      if (state.op === 'update') {
        const matched = applyFilters(rows);
        for (const r of matched) {
          Object.assign(r, state.payload);
        }
        if (state.singleMode) {
          return matched[0]
            ? { data: matched[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        return { data: matched, error: null };
      }

      if (state.op === 'delete') {
        const matched = new Set(applyFilters(rows));
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matched.has(rows[i])) rows.splice(i, 1);
        }
        return { data: [...matched], error: null };
      }

      return { data: null, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      upsert(payload) {
        state.op = 'upsert';
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push([col, val]);
        return builder;
      },
      in(col, vals) {
        state.inFilter = [col, vals];
        return builder;
      },
      order(col, opts = {}) {
        state.orderBy = [col, opts.ascending !== false];
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return exec();
      },
      single() {
        state.singleMode = 'single';
        return exec();
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      }
    };

    return builder;
  };
}

describe('Admin dashboard & Instagram agent integration', () => {
  let app;
  let originalFrom;
  let originalCallCompletion;
  let originalFetch;
  let tables;
  const llmCalls = [];

  before(async () => {
    originalFrom = supabase.from.bind(supabase);
    originalCallCompletion = agentEngine._callCompletion.bind(agentEngine);
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes('graph.instagram.com') || String(url).includes('graph.facebook.com')) {
        return new Response(
          JSON.stringify({ name: 'Karthik Raja', username: 'karthik_r' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return originalFetch(url);
    };

    app = await buildApp();
  });

  beforeEach(() => {
    resetAllAuthRateLimits();
    clearAgentSettingsCache();
    agentEngine.sessions.clear();
    llmCalls.length = 0;

    tables = {
      agent_settings: [],
      agent_conversations: [
        {
          id: 'ig_919876543210',
          channel: 'instagram',
          status: 'active',
          customer_name: 'Instagram Customer',
          total_messages: 1,
          last_message: 'Swift iruku sir, 5.8L.',
          last_message_at: '2026-11-29T08:00:00.000Z',
          created_at: '2026-11-29T08:00:00.000Z'
        },
        {
          id: 'web_sess_101',
          channel: 'web',
          status: 'active',
          customer_name: null,
          total_messages: 1,
          last_message: 'We have 2 petrol hatchbacks.',
          last_message_at: '2026-11-28T10:00:00.000Z',
          created_at: '2026-11-28T10:00:00.000Z'
        }
      ],
      agent_messages: [
        {
          id: 'm1',
          session_id: 'ig_919876543210',
          channel: 'instagram',
          user_prompt: 'Swift iruka?',
          assistant_response: 'Swift iruku sir, 5.8L.',
          tool_calls: [{ tool: 'execute_read_only_sql', query: 'SELECT * FROM cars LIMIT 1' }],
          tool_results: [{ count: 1, durationMs: 42, success: true }],
          matched_cars: [{ id: 'car-1', title: '2021 Maruti Swift VXi', price: 580000 }],
          total_tokens: 450,
          cost_usd: 0.00012,
          cost_inr: 0.0104,
          created_at: '2026-11-29T08:00:00.000Z'
        },
        {
          id: 'm2',
          session_id: 'web_sess_101',
          channel: 'web',
          user_prompt: 'Petrol hatchbacks?',
          assistant_response: 'We have 2 petrol hatchbacks.',
          tool_calls: [],
          tool_results: [],
          matched_cars: [],
          total_tokens: 300,
          cost_usd: 0.00008,
          cost_inr: 0.0069,
          created_at: '2026-11-28T10:00:00.000Z'
        }
      ],
      agent_conversation_summaries: [],
      cars: [
        {
          id: 'car-1',
          body_type: 'Hatchback',
          fuel: 'Petrol',
          listing_status: 'Available',
          is_draft: false,
          image: 'https://example.com/swift.jpg'
        }
      ],
      dealers: [{ name: 'Harsha Cars Tiruppur', city: 'Tiruppur' }]
    };

    supabase.from = createSupabaseMock(tables);
    agentEngine._callCompletion = async (messages, _signal, _toolChoice, opts) => {
      llmCalls.push({ messages, opts });
      return {
        response: {
          choices: [{ message: { content: 'Test reply from agent.', tool_calls: [] } }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
        },
        provider: 'mock',
        model: env.AGENT_MODEL
      };
    };
  });

  after(async () => {
    supabase.from = originalFrom;
    agentEngine._callCompletion = originalCallCompletion;
    globalThis.fetch = originalFetch;
    await app.close();
  });

  test('Default prompt includes Rules: block compatible with insta_agent_admin and resolves tenant IDs', () => {
    const rendered = renderSystemPrompt();
    const lines = rendered.split('\n');
    const rulesIdx = lines.findIndex((l) => l.trim() === 'Rules:');
    assert.ok(rulesIdx !== -1, 'Rendered prompt should contain an exact "Rules:" line');
    assert.ok(lines[rulesIdx + 1].startsWith('1. '));
    assert.ok(!rendered.includes('{{'));

    assert.equal(resolveTenantId('tenant_esan'), env.DEFAULT_TENANT_ID);
    assert.equal(resolveTenantId('harsha_cars'), 'harsha_cars');
    assert.equal(resolveTenantId(''), env.DEFAULT_TENANT_ID);
  });

  test('Admin endpoints require x-admin-key and support settings CRUD + preview', async () => {
    const unauthorized = await app.inject({
      method: 'GET',
      url: '/v1/admin/agent/settings?tenant_id=tenant_esan'
    });
    assert.equal(unauthorized.statusCode, 403);

    const headers = { 'x-admin-key': env.ADMIN_API_KEY };

    const getRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/agent/settings?tenant_id=tenant_esan',
      headers
    });
    assert.equal(getRes.statusCode, 200);
    const initial = getRes.json();
    assert.equal(initial.settings.auto_reply_enabled, true);
    assert.equal(initial.defaults.system_prompt, DEFAULT_SYSTEM_PROMPT);
    assert.deepEqual(initial.settings.tone, DEFAULT_TONE);

    const badPut = await app.inject({
      method: 'PUT',
      url: '/v1/admin/agent/settings?tenant_id=tenant_esan',
      headers,
      payload: { temperature: 9 }
    });
    assert.equal(badPut.statusCode, 400);

    const putRes = await app.inject({
      method: 'PUT',
      url: '/v1/admin/agent/settings?tenant_id=tenant_esan',
      headers,
      payload: {
        auto_reply_enabled: true,
        dos: ['Greet warmly'],
        donts: ['Never promise discounts without manager approval'],
        extra_instructions: 'Zero down payment available on select Hatchbacks.',
        tone: { formality: 'casual', emoji: 'none', language: 'english' },
        temperature: 0.45,
        max_tokens: 225
      }
    });
    assert.equal(putRes.statusCode, 200);
    const updated = putRes.json();
    assert.equal(updated.settings.temperature, 0.45);
    assert.equal(updated.settings.max_tokens, 225);
    assert.ok(updated.rendered_prompt.includes('Always do:\n- Greet warmly'));
    assert.ok(updated.rendered_prompt.includes('Never do:\n- Never promise discounts'));
    assert.ok(updated.rendered_prompt.includes('Do not use emojis.'));
    assert.ok(updated.rendered_prompt.includes('Always reply in English.'));

    const previewRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/agent/preview?tenant_id=tenant_esan',
      headers,
      payload: {
        system_prompt: 'Custom {{company_name}} prompt. Tone: {{tone}}.',
        tone: { description: 'super crisp' }
      }
    });
    assert.equal(previewRes.statusCode, 200);
    assert.ok(previewRes.json().rendered_prompt.includes('Tone: super crisp.'));
  });

  test('Admin stats, conversations list, and thread detail work with channel filters and non-UUID session IDs', async () => {
    const headers = { 'x-admin-key': env.ADMIN_API_KEY };

    const statsRes = await app.inject({ method: 'GET', url: '/v1/admin/stats', headers });
    assert.equal(statsRes.statusCode, 200);
    const stats = statsRes.json();
    assert.equal(stats.totals.conversations, 2);
    assert.equal(stats.totals.replies, 2);
    assert.equal(stats.usage.tokens, 750);
    assert.equal(stats.daily_replies.length, 14);

    const igListRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations?channel=instagram&q=Swift',
      headers
    });
    assert.equal(igListRes.statusCode, 200);
    const igList = igListRes.json();
    assert.equal(igList.total, 1);
    assert.equal(igList.conversations[0].id, 'ig_919876543210');
    assert.equal(igList.conversations[0].message_count, 2);

    const detailRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations/ig_919876543210',
      headers
    });
    assert.equal(detailRes.statusCode, 200);
    const detail = detailRes.json();
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[1].product_cards[0].thumbnail_url, 'https://example.com/swift.jpg');
    assert.equal(detail.tool_calls[0].latency_ms, 42);
  });

  test('Saved admin settings flow into agentEngine and paused auto-reply stores Instagram DMs without replying', async () => {
    await updateAgentSettings('tenant_esan', {
      auto_reply_enabled: false,
      dos: ['Always mention 200-point inspection'],
      temperature: 0.65,
      max_tokens: 200
    });

    // 1. Incoming Instagram DM while paused should store message without invoking LLM
    const pausedWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/instagram/webhook',
      payload: {
        object: 'instagram',
        entry: [
          {
            messaging: [
              {
                sender: { id: '555000111' },
                message: { text: 'Do you have Creta?' }
              }
            ]
          }
        ]
      }
    });
    assert.equal(pausedWebhookRes.statusCode, 200);
    // Allow async background handler a tick to finish
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(llmCalls.length, 0, 'LLM must not be called when auto_reply_enabled is false');
    const pausedRow = tables.agent_messages.find((m) => m.session_id === 'ig_555000111');
    assert.ok(pausedRow, 'Paused DM should be stored in agent_messages');
    assert.equal(pausedRow.user_prompt, 'Do you have Creta?');
    assert.equal(pausedRow.assistant_response, null);

    // Verify paused thread shows up in admin Messages
    const detailRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations/ig_555000111',
      headers: { 'x-admin-key': env.ADMIN_API_KEY }
    });
    assert.equal(detailRes.statusCode, 200);
    assert.equal(detailRes.json().conversation.customer_name, 'Karthik Raja (@karthik_r)');
    assert.deepEqual(
      detailRes.json().messages.map((m) => ({ role: m.role, text: m.text })),
      [{ role: 'user', text: 'Do you have Creta?' }]
    );

    // 2. Re-enable auto-reply and run a turn — should include paused DM in context & apply saved settings
    await updateAgentSettings('tenant_esan', { auto_reply_enabled: true });

    await agentEngine.run({
      prompt: 'Under 10 lakhs please',
      sessionId: 'ig_555000111',
      channel: 'instagram'
    });

    assert.equal(llmCalls.length, 1);
    const { messages, opts } = llmCalls[0];
    assert.equal(opts.temperature, 0.65);
    assert.equal(opts.maxTokens, 200);
    assert.ok(messages[0].content.includes('Always mention 200-point inspection'));
    assert.ok(
      messages.some((m) => m.role === 'user' && m.content === 'Do you have Creta?'),
      'Prior DM saved while paused should be loaded into context once resumed'
    );
  });

  test('Leaked DeepSeek DSML tool markup is parsed, executed, and never reaches user output', async () => {
    const rawDsmlFromScreenshot = `<｜DSML｜calls>
<｜DSML｜invoke name="execute_read_only_sql">
<｜DSML｜parameter name="interim_message" string="true">Checking our stock count...</｜DSML｜parameter>
<｜DSML｜parameter name="query" string="true">SELECT id, title, body_type, location FROM public.cars WHERE listing_status = 'Available' AND is_draft = false ORDER BY id</｜DSML｜parameter>
</｜DSML｜invoke>
</｜DSML｜calls>`;

    const extracted = extractLeakedToolCalls(rawDsmlFromScreenshot);
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].function.name, 'execute_read_only_sql');
    assert.ok(JSON.parse(extracted[0].function.arguments).query.includes('FROM public.cars'));

    assert.equal(sanitizeAgentText(rawDsmlFromScreenshot), '');
    assert.equal(
      sanitizeAgentText('Here is what we have <｜DSML｜calls><｜DSML｜invoke name="execute_read_only_sql">truncated'),
      'Here is what we have'
    );
    assert.equal(looksLikeToolLeak(rawDsmlFromScreenshot), true);

    let turn = 0;
    agentEngine._callCompletion = async (messages, _signal, toolChoice) => {
      turn += 1;
      llmCalls.push({ messages, toolChoice });
      if (turn === 1) {
        // Simulate provider returning raw DSML in content with empty tool_calls
        return {
          response: {
            choices: [{ message: { content: rawDsmlFromScreenshot, tool_calls: [] } }],
            usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 }
          },
          provider: 'mock',
          model: env.AGENT_MODEL
        };
      }
      return {
        response: {
          choices: [{ message: { content: 'We currently have 8 cars in stock.', tool_calls: [] } }],
          usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 }
        },
        provider: 'mock',
        model: env.AGENT_MODEL
      };
    };

    const result = await agentEngine.run({
      prompt: 'How many cars are available?',
      sessionId: 'ig_dsml_test',
      channel: 'instagram'
    });

    assert.equal(turn, 2, 'Should execute recovered SQL and run synthesis turn');
    assert.equal(result.sqlQueries.length, 1);
    assert.equal(result.text, 'We currently have 8 cars in stock.');
    assert.ok(!looksLikeToolLeak(result.text));

    // Also test worst-case: provider leaks DSML on EVERY turn -> must still never leak DSML
    agentEngine._callCompletion = async () => ({
      response: {
        choices: [{ message: { content: '<|DSML|calls><|DSML|invoke name="execute_read_only_sql">broken', tool_calls: [] } }],
        usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 }
      },
      provider: 'mock',
      model: env.AGENT_MODEL
    });

    const worstCase = await agentEngine.run({
      prompt: 'Anything available?',
      sessionId: 'ig_dsml_worst',
      channel: 'instagram'
    });

    assert.ok(worstCase.text.length > 0);
    assert.equal(looksLikeToolLeak(worstCase.text), false);
  });

  test('Classifier service + PATCH intent edit + DELETE conversation endpoints work cleanly', async () => {
    const headers = { 'x-admin-key': env.ADMIN_API_KEY };

    // 1. Classify using mock OpenRouter client
    const mockClassifierClient = {
      chat: {
        completions: {
          create: async ({ messages }) => {
            const promptText = messages[1].content;
            const isIg = promptText.includes('Swift');
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      buying_intent: isIg ? 'high' : 'medium',
                      summary: isIg
                        ? 'Customer asked for Swift availability and pricing.'
                        : 'Customer browsing petrol hatchbacks.'
                    })
                  }
                }
              ]
            };
          }
        }
      }
    };

    const firstRun = await classifyConversations({ client: mockClassifierClient });
    assert.equal(firstRun.classified, 2);
    assert.equal(firstRun.failed, 0);

    // Second run without force should skip already up-to-date threads
    const secondRun = await classifyConversations({ client: mockClassifierClient });
    assert.equal(secondRun.classified, 0);
    assert.equal(secondRun.skipped_up_to_date, 2);

    // Filter by buying_intent=high
    const highList = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations?buying_intent=high',
      headers
    });
    assert.equal(highList.statusCode, 200);
    assert.equal(highList.json().total, 1);
    assert.equal(highList.json().conversations[0].id, 'ig_919876543210');

    // 2. Manual PATCH buying_intent from right-click menu
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/v1/admin/conversations/ig_919876543210',
      headers,
      payload: { buying_intent: 'need_human_review' }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().conversation.buying_intent, 'need_human_review');

    // 3. Cron endpoint HTTP route validation
    const badClassify = await app.inject({
      method: 'POST',
      url: '/v1/admin/conversations/classify',
      headers,
      payload: { limit: 999 }
    });
    assert.equal(badClassify.statusCode, 400);

    // 4. DELETE conversation from right-click menu
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/v1/admin/conversations/web_sess_101',
      headers
    });
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.json(), { deleted: true, id: 'web_sess_101' });

    const afterDel = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations/web_sess_101',
      headers
    });
    assert.equal(afterDel.statusCode, 404);
  });

  test('Main agent marks buying intent automatically in parallel with SQL tool calls', async () => {
    let step = 0;
    agentEngine._callCompletion = async (_messages, _signal, toolChoice) => {
      step += 1;
      if (step === 1) {
        assert.equal(toolChoice, 'auto');
        return {
          response: {
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: 'tc_sql',
                      type: 'function',
                      function: {
                        name: 'execute_read_only_sql',
                        arguments: JSON.stringify({
                          interim_message: 'Checking Swift options...',
                          query: "SELECT id, title, price, fuel, transmission, location FROM public.cars WHERE listing_status = 'Available' AND is_draft = false LIMIT 2"
                        })
                      }
                    },
                    {
                      id: 'tc_intent',
                      type: 'function',
                      function: {
                        name: 'mark_buying_intent',
                        arguments: JSON.stringify({
                          buying_intent: 'high',
                          summary: 'Wants to book a test drive for a Swift.'
                        })
                      }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 150, completion_tokens: 45, total_tokens: 195 }
          },
          provider: 'mock',
          model: env.AGENT_MODEL
        };
      }

      return {
        response: {
          choices: [{ message: { content: '2021 Swift is ready in Tiruppur. When do you want to drop by?', tool_calls: [] } }],
          usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220 }
        },
        provider: 'mock',
        model: env.AGENT_MODEL
      };
    };

    const res = await agentEngine.run({
      prompt: 'Swift iruka? Test drive book pannalama?',
      sessionId: 'ig_parallel_intent_1',
      channel: 'instagram'
    });

    assert.equal(step, 2);
    assert.equal(res.buyingIntent, 'high');
    assert.equal(res.intentSummary, 'Wants to book a test drive for a Swift.');

    // Wait briefly for non-blocking logAgentInteraction write into mock Supabase
    await new Promise((r) => setTimeout(r, 40));
    const conv = tables.agent_conversations.find((c) => c.id === 'ig_parallel_intent_1');
    assert.ok(conv, 'Conversation should be persisted');
    assert.equal(conv.buying_intent, 'high');
    assert.equal(conv.intent_summary, 'Wants to book a test drive for a Swift.');
  });

  test('Admin login, HMAC session verification, brute-force rate limit, and analytics protection work', async () => {
    // 1. Wrong password -> 401
    const badLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: 'wrong-password' }
    });
    assert.equal(badLogin.statusCode, 401);

    // 2. Valid .env credentials -> 200 + HMAC token
    const goodLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
    });
    assert.equal(goodLogin.statusCode, 200);
    const { token } = goodLogin.json();
    assert.ok(token && token.includes('.'));

    // 3. Verify token works on /auth/verify and protected routes
    const verifyRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/auth/verify',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(verifyRes.statusCode, 200);
    assert.equal(verifyRes.json().authenticated, true);

    const analyticsBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/analytics/summary'
    });
    assert.equal(analyticsBlocked.statusCode, 403);

    const analyticsAllowed = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/analytics/summary',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(analyticsAllowed.statusCode, 200);

    const igStatusBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/instagram/status'
    });
    assert.equal(igStatusBlocked.statusCode, 403);

    // 4. Tampered token rejected
    const tampered = await app.inject({
      method: 'GET',
      url: '/v1/admin/auth/verify',
      headers: { Authorization: `Bearer ${token}tampered` }
    });
    assert.equal(tampered.statusCode, 401);

    // 5. 5 consecutive failures trigger 429 lockout
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/v1/admin/auth/login',
        payload: { username: env.ADMIN_USERNAME, password: 'bad' }
      });
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
    });
    assert.equal(locked.statusCode, 429);
  });

  test('WhatsApp webhook verifies with Meta and stores inbound texts while auto-reply is paused', async () => {
    const challenge = 'wa_challenge_8841';
    const ok = await app.inject({
      method: 'GET',
      url: `/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.WHATSAPP_VERIFY_TOKEN)}&hub.challenge=${challenge}`
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.body, challenge);

    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=nope'
    });
    assert.equal(denied.statusCode, 403);

    const statusBlocked = await app.inject({ method: 'GET', url: '/api/v1/whatsapp/status' });
    assert.equal(statusBlocked.statusCode, 403);

    const statusOk = await app.inject({
      method: 'GET',
      url: '/api/v1/whatsapp/status',
      headers: { 'x-admin-key': env.ADMIN_API_KEY }
    });
    assert.equal(statusOk.statusCode, 200);
    assert.equal(statusOk.json().webhookPath, '/api/v1/whatsapp/webhook');

    await updateAgentSettings('tenant_esan', { auto_reply_enabled: false });
    const beforeLlm = llmCalls.length;

    const inbound = await app.inject({
      method: 'POST',
      url: '/api/v1/whatsapp/webhook',
      payload: {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: '123456789' },
                  contacts: [{ profile: { name: 'Priya' }, wa_id: '919812345678' }],
                  messages: [
                    {
                      from: '919812345678',
                      id: 'wamid.test',
                      type: 'text',
                      text: { body: 'Any Swift under 6 lakhs?' }
                    }
                  ]
                }
              }
            ]
          }
        ]
      }
    });
    assert.equal(inbound.statusCode, 200);
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(llmCalls.length, beforeLlm);
    const row = tables.agent_messages.find((m) => m.session_id === 'wa_919812345678');
    assert.ok(row);
    assert.equal(row.channel, 'whatsapp');
    assert.equal(row.user_prompt, 'Any Swift under 6 lakhs?');
    assert.equal(row.assistant_response, null);

    const thread = await app.inject({
      method: 'GET',
      url: '/v1/admin/conversations/wa_919812345678',
      headers: { 'x-admin-key': env.ADMIN_API_KEY }
    });
    assert.equal(thread.statusCode, 200);
    assert.equal(thread.json().conversation.channel, 'whatsapp');
    assert.equal(thread.json().conversation.customer_name, 'Priya');

    await updateAgentSettings('tenant_esan', { auto_reply_enabled: true });
  });
});
