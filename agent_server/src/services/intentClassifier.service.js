import OpenAI from 'openai';
import env from '../config/env.js';
import logger from '../utils/logger.js';
import { supabase } from '../db/pool.js';
import { sanitizeAgentText } from '../agent/dsmlParser.js';

export const BUYING_INTENTS = ['other', 'low', 'medium', 'high', 'need_human_review'];

const CLASSIFIER_SYSTEM_PROMPT = `You classify customer conversations for Harsha Cars (a used car dealership in Tamil Nadu) and summarize them in 1 short sentence.

Respond ONLY with valid JSON matching this schema:
{"buying_intent":"other|low|medium|high|need_human_review","summary":"1 short sentence (max 18 words) describing what the customer wants"}

Classification rules:
- "high": Customer wants to book a test drive, visit the showroom, negotiate final price, check loan/EMI for a specific car, or is ready to buy soon.
- "medium": Customer is actively asking about specific models, budgets, fuel/transmission options, or comparing cars in stock.
- "low": Casual greeting, vague curiosity, or early browsing without a clear model or budget.
- "need_human_review": Customer wants to sell/exchange a car, has a complaint/issue, asks complex RC/insurance/custom finance questions, got frustrated, or the assistant failed to answer properly.
- "other": Spam, test/debug messages, gibberish, or unrelated non-car messages.`;

function getClassifierClient() {
  return new OpenAI({
    apiKey: env.OPENROUTER_API_KEY,
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: {
      'HTTP-Referer': 'https://harshacars.com',
      'X-Title': 'Harsha Cars Intent Classifier'
    }
  });
}

function buildTranscript(turns = []) {
  const recent = turns.slice(-12);
  return recent
    .map((t) => {
      const userLine = `Customer: ${String(t.user_prompt || '').trim()}`;
      const cleanReply = sanitizeAgentText(t.assistant_response || '');
      const assistantLine = cleanReply ? `Agent: ${cleanReply}` : null;
      return assistantLine ? `${userLine}\n${assistantLine}` : userLine;
    })
    .join('\n')
    .slice(0, 3500);
}

function parseClassifierJson(raw = '', fallbackText = '') {
  const text = String(raw || '').trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const intent = BUYING_INTENTS.includes(parsed.buying_intent) ? parsed.buying_intent : null;
      const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 220) : '';
      if (intent) {
        return {
          buying_intent: intent,
          summary: summary || fallbackText.slice(0, 140)
        };
      }
    } catch {
      // fall through to heuristic parser
    }
  }

  const lower = text.toLowerCase();
  const matchedIntent = BUYING_INTENTS.find((k) => new RegExp(`\\b${k}\\b`).test(lower)) || 'other';
  return {
    buying_intent: matchedIntent,
    summary: fallbackText.slice(0, 140)
  };
}

/**
 * Classifies a single conversation transcript using the configured OpenRouter classifier model
 * (falling back to AGENT_MODEL if the classifier model errors).
 */
export async function classifyTranscript(turns = [], { client = null, model = env.CLASSIFIER_MODEL } = {}) {
  const transcript = buildTranscript(turns);
  const lastUserPrompt = [...turns].reverse().find((t) => t.user_prompt)?.user_prompt || '';
  if (!transcript.trim()) {
    return { buying_intent: 'other', summary: 'Empty conversation', model: 'none' };
  }

  const openai = client || getClassifierClient();
  const modelsToTry = [...new Set([model, env.AGENT_MODEL].filter(Boolean))];
  let lastErr = null;

  for (const m of modelsToTry) {
    try {
      const res = await openai.chat.completions.create({
        model: m,
        temperature: 0,
        max_tokens: 140,
        messages: [
          { role: 'system', content: CLASSIFIER_SYSTEM_PROMPT },
          { role: 'user', content: `Conversation:\n${transcript}` }
        ]
      });
      const content = res.choices?.[0]?.message?.content || '';
      const parsed = parseClassifierJson(content, lastUserPrompt);
      return { ...parsed, model: m };
    } catch (err) {
      lastErr = err;
      logger.warn({ err: err.message, model: m }, 'Classifier model attempt failed');
    }
  }

  throw lastErr || new Error('All classifier models failed');
}

/**
 * Summarizes and classifies conversations in Supabase.
 * Intended to be triggered by a scheduled cron job (or manually from admin).
 * By default (`force = false`), only classifies threads that are unclassified or
 * received new messages after `intent_classified_at`.
 */
export async function classifyConversations({
  sessionId = null,
  force = false,
  limit = 25,
  client = null,
  model = env.CLASSIFIER_MODEL
} = {}) {
  let convQuery = supabase
    .from('agent_conversations')
    .select('*')
    .order('last_message_at', { ascending: false });

  if (sessionId) {
    convQuery = convQuery.eq('id', sessionId);
  }

  const [{ data: convRows, error: convErr }, { data: msgRows, error: msgErr }] = await Promise.all([
    convQuery,
    sessionId
      ? supabase
          .from('agent_messages')
          .select('id, session_id, user_prompt, assistant_response, created_at')
          .eq('session_id', sessionId)
          .order('created_at', { ascending: true })
      : supabase
          .from('agent_messages')
          .select('id, session_id, user_prompt, assistant_response, created_at')
          .order('created_at', { ascending: true })
  ]);

  if (convErr && convErr.code !== 'PGRST205') {
    throw new Error(`Failed to fetch conversations: ${convErr.message}`);
  }
  if (msgErr && msgErr.code !== 'PGRST205') {
    throw new Error(`Failed to fetch messages: ${msgErr.message}`);
  }

  const turnsBySession = new Map();
  for (const m of msgRows || []) {
    if (!turnsBySession.has(m.session_id)) turnsBySession.set(m.session_id, []);
    turnsBySession.get(m.session_id).push(m);
  }

  const candidates = [];
  for (const c of convRows || []) {
    const turns = turnsBySession.get(c.id) || [];
    if (turns.length === 0) continue;

    if (!force && c.intent_classified_at) {
      const classifiedTs = new Date(c.intent_classified_at).getTime();
      const latestTurnTs = new Date(turns[turns.length - 1].created_at || c.last_message_at || 0).getTime();
      if (latestTurnTs <= classifiedTs) {
        continue;
      }
    }
    candidates.push({ conv: c, turns });
  }

  const batch = candidates.slice(0, limit);
  const results = [];
  let classifiedCount = 0;
  let failedCount = 0;

  for (const { conv, turns } of batch) {
    try {
      const out = await classifyTranscript(turns, { client, model });
      const nowIso = new Date().toISOString();

      const { error: updErr } = await supabase
        .from('agent_conversations')
        .update({
          buying_intent: out.buying_intent,
          intent_summary: out.summary,
          intent_classified_at: nowIso,
          intent_model: out.model,
          updated_at: nowIso
        })
        .eq('id', conv.id);

      if (updErr) {
        throw new Error(updErr.message);
      }

      classifiedCount += 1;
      results.push({
        id: conv.id,
        buying_intent: out.buying_intent,
        intent_summary: out.summary,
        model: out.model,
        status: 'classified'
      });
    } catch (err) {
      failedCount += 1;
      results.push({
        id: conv.id,
        status: 'error',
        error: err.message
      });
    }
  }

  return {
    scanned: (convRows || []).length,
    eligible: candidates.length,
    processed: batch.length,
    classified: classifiedCount,
    failed: failedCount,
    skipped_up_to_date: Math.max(0, (convRows || []).length - candidates.length),
    model,
    results
  };
}

export default {
  BUYING_INTENTS,
  classifyTranscript,
  classifyConversations
};
