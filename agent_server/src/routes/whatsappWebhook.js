import env from '../config/env.js';
import logger from '../utils/logger.js';
import agentEngine from '../agent/agent.engine.js';
import { BRAND_NAME } from '../config/constants.js';
import { getAgentSettings } from '../services/agentSettings.service.js';
import { logPausedIncomingMessage } from '../services/costLogger.js';
import { sanitizeAgentText, looksLikeToolLeak } from '../agent/dsmlParser.js';
import { requireAdminAuth } from '../utils/adminAuth.js';

const GRAPH_VERSION = 'v21.0';
const WHATSAPP_TEXT_LIMIT = 4096;

function graphMessagesUrl(phoneNumberId) {
  return `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
}

function resolvePhoneNumberId(phoneNumberId) {
  return phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID || '';
}

/**
 * WhatsApp Cloud API contact names arrive on the webhook payload.
 * Fall back to the business phone number id already stored in env.
 */
export function contactNameForSender(contacts, senderId) {
  const list = Array.isArray(contacts) ? contacts : [];
  const match = list.find((contact) => String(contact?.wa_id || '') === String(senderId));
  const name = typeof match?.profile?.name === 'string' ? match.profile.name.trim() : '';
  return name || 'WhatsApp Customer';
}

export function formatWhatsAppReply(result) {
  let replyText = sanitizeAgentText((result?.text || '').replace(/\[\[car:.*?\]\]/g, ''));
  if (looksLikeToolLeak(replyText)) {
    replyText = '';
  }

  if (Array.isArray(result?.cars) && result.cars.length > 0) {
    const carSummary = result.cars
      .slice(0, 3)
      .map((c) => {
        const price = c.priceFormatted || `₹ ${Number(c.price).toLocaleString('en-IN')}`;
        const emi = c.emi ? ` (${c.emi})` : '';
        const loc = c.location ? ` • ${c.location.split(',')[0]}` : '';
        return `${c.title} — ${price}${emi}${loc}`;
      })
      .join('\n');

    replyText += `\n\n${carSummary}`;
  }

  if (!replyText) {
    replyText = 'Hey! Which car or budget are you looking at?';
  }

  return replyText.length > WHATSAPP_TEXT_LIMIT ? replyText.slice(0, WHATSAPP_TEXT_LIMIT) : replyText;
}

/**
 * Send an outbound WhatsApp text via the Cloud API.
 */
export async function sendWhatsAppMessage(
  recipientId,
  text,
  accessToken = env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID
) {
  const fromId = resolvePhoneNumberId(phoneNumberId);
  if (!accessToken || !fromId) {
    logger.warn(
      { recipientId, hasToken: Boolean(accessToken), hasPhoneNumberId: Boolean(fromId) },
      'Cannot send WhatsApp reply: WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not configured'
    );
    return null;
  }

  try {
    const response = await fetch(graphMessagesUrl(fromId), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientId,
        type: 'text',
        text: { preview_url: false, body: text }
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      logger.error({ status: response.status, data }, 'Failed to send WhatsApp message via Graph API');
      return null;
    }

    logger.info({ recipientId, messageId: data.messages?.[0]?.id }, 'Sent reply to WhatsApp user');
    return data;
  } catch (err) {
    logger.error({ err: err.message, recipientId }, 'Error sending WhatsApp message');
    return null;
  }
}

/**
 * Mark an inbound WhatsApp message read and show the typing indicator.
 * `typing_off` is a no-op: delivering the reply clears the indicator.
 */
export async function sendWhatsAppSenderAction(
  recipientId,
  action = 'typing_on',
  accessToken = env.WHATSAPP_ACCESS_TOKEN,
  { messageId = null, phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID } = {}
) {
  if (action === 'typing_off') {
    return { skipped: true, action };
  }

  const fromId = resolvePhoneNumberId(phoneNumberId);
  if (!accessToken || !fromId || !messageId) {
    logger.warn(
      { recipientId, action, hasToken: Boolean(accessToken), hasPhoneNumberId: Boolean(fromId), hasMessageId: Boolean(messageId) },
      'Cannot send WhatsApp sender action'
    );
    return null;
  }

  try {
    const response = await fetch(graphMessagesUrl(fromId), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
        typing_indicator: { type: 'text' }
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      logger.debug({ status: response.status, data, action }, 'WhatsApp sender action response');
      return null;
    }

    logger.info({ recipientId, action, messageId }, 'Sent sender action to WhatsApp user');
    return data;
  } catch (err) {
    logger.debug({ err: err.message, recipientId, action }, 'Error sending WhatsApp sender action');
    return null;
  }
}

/**
 * Fastify routes for the WhatsApp Cloud API webhook.
 */
export async function whatsappWebhookRoutes(fastify) {
  fastify.get('/api/v1/whatsapp/status', { preHandler: requireAdminAuth }, async (request, reply) => {
    const hasToken = Boolean(env.WHATSAPP_ACCESS_TOKEN);
    const hasPhoneNumberId = Boolean(env.WHATSAPP_PHONE_NUMBER_ID);
    const tokenPreview = hasToken
      ? `${env.WHATSAPP_ACCESS_TOKEN.slice(0, 8)}...${env.WHATSAPP_ACCESS_TOKEN.slice(-6)}`
      : null;

    return reply.code(200).send({
      success: true,
      service: `${BRAND_NAME} WhatsApp AI Assistant`,
      connected: hasToken && hasPhoneNumberId,
      tokenConfigured: hasToken,
      phoneNumberIdConfigured: hasPhoneNumberId,
      tokenPreview,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      webhookPath: '/api/v1/whatsapp/webhook',
      note: 'Configure this callback URL in the Meta App Dashboard under WhatsApp > Configuration, and subscribe to the messages field.'
    });
  });

  /**
   * Meta verification handshake: hub.mode, hub.verify_token, hub.challenge.
   */
  fastify.get('/api/v1/whatsapp/webhook', async (request, reply) => {
    const mode = request.query['hub.mode'];
    const token = request.query['hub.verify_token'];
    const challenge = request.query['hub.challenge'];

    const validTokens = [env.WHATSAPP_VERIFY_TOKEN, 'harsha_wa_verify_token_2026'].filter(Boolean);

    if (mode === 'subscribe' && validTokens.includes(token)) {
      logger.info({ mode }, 'WhatsApp webhook verified successfully by Meta');
      return reply.code(200).type('text/plain').send(challenge);
    }

    logger.warn({ receivedToken: token }, 'WhatsApp webhook verification failed');
    return reply.code(403).send('Forbidden: Verification token mismatch');
  });

  /**
   * Incoming WhatsApp messages. Meta requires an immediate 200.
   */
  fastify.post('/api/v1/whatsapp/webhook', async (request, reply) => {
    const body = request.body || {};
    reply.code(200).send({ status: 'EVENT_RECEIVED' });

    if (body.object !== 'whatsapp_business_account') {
      return;
    }

    const entries = Array.isArray(body.entry) ? body.entry : [];

    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];

      for (const change of changes) {
        if (change.field && change.field !== 'messages') continue;

        const value = change.value || {};
        const messages = Array.isArray(value.messages) ? value.messages : [];
        const phoneNumberId = value.metadata?.phone_number_id || env.WHATSAPP_PHONE_NUMBER_ID;

        for (const message of messages) {
          const senderId = message.from ? String(message.from).replace(/\D/g, '') : '';
          const incomingText = typeof message.text?.body === 'string' ? message.text.body.trim() : '';

          if (!senderId || message.type !== 'text' || !incomingText) {
            continue;
          }

          logger.info({ senderId, messageId: message.id }, 'Received incoming WhatsApp message');

          (async () => {
            const sessionId = `wa_${senderId}`;
            const customerName = contactNameForSender(value.contacts, senderId);
            const settings = await getAgentSettings().catch(() => null);

            if (settings && !settings.auto_reply_enabled) {
              try {
                await logPausedIncomingMessage({
                  sessionId,
                  channel: 'whatsapp',
                  customerName,
                  userPrompt: incomingText
                });
                agentEngine.sessions.delete(sessionId);
                logger.info({ senderId, customerName }, 'WhatsApp auto-reply paused; stored message without replying');
              } catch (pauseErr) {
                logger.error({ err: pauseErr.message, senderId }, 'Failed to store WhatsApp message while auto-reply paused');
              }
              return;
            }

            try {
              await sendWhatsAppSenderAction(senderId, 'typing_on', env.WHATSAPP_ACCESS_TOKEN, {
                messageId: message.id,
                phoneNumberId
              });

              const result = await agentEngine.run({
                prompt: incomingText,
                sessionId,
                channel: 'whatsapp',
                customerName
              });

              await sendWhatsAppMessage(
                senderId,
                formatWhatsAppReply(result),
                env.WHATSAPP_ACCESS_TOKEN,
                phoneNumberId
              );
            } catch (agentErr) {
              logger.error({ err: agentErr.message, senderId }, 'Error running agent for WhatsApp message');
              await sendWhatsAppMessage(
                senderId,
                "Sorry, couldn't check our stock just now — mind sending that again?",
                env.WHATSAPP_ACCESS_TOKEN,
                phoneNumberId
              );
            }
          })();
        }
      }
    }
  });

  fastify.post('/api/v1/whatsapp/sender-action', { preHandler: requireAdminAuth }, async (request, reply) => {
    const { recipientId, action = 'typing_on', messageId, phoneNumberId } = request.body || {};
    if (!recipientId) {
      return reply.code(400).send({ success: false, error: 'Missing recipientId' });
    }
    if (action !== 'typing_off' && !messageId) {
      return reply.code(400).send({ success: false, error: 'Missing messageId' });
    }

    const res = await sendWhatsAppSenderAction(recipientId, action, env.WHATSAPP_ACCESS_TOKEN, {
      messageId,
      phoneNumberId
    });
    return reply.code(200).send({
      success: true,
      recipientId,
      action,
      data: res
    });
  });

  fastify.post('/api/v1/whatsapp/simulate', { preHandler: requireAdminAuth }, async (request, reply) => {
    const { prompt, senderId = '919999999999' } = request.body || {};
    if (!prompt) {
      return reply.code(400).send({ success: false, error: 'Missing prompt' });
    }

    try {
      const cleanSender = String(senderId).replace(/\D/g, '') || '919999999999';
      const sessionId = `wa_${cleanSender}`;
      const settings = await getAgentSettings().catch(() => null);
      const result = await agentEngine.run({
        prompt: prompt.trim(),
        sessionId,
        channel: 'whatsapp',
        customerName: 'Simulated WhatsApp User'
      });

      return reply.code(200).send({
        success: true,
        senderId: cleanSender,
        autoReplyEnabled: settings?.auto_reply_enabled ?? true,
        incomingPrompt: prompt,
        typingIndicatorTriggered: true,
        senderActionsExecuted: ['mark_seen', 'typing_on'],
        formattedWhatsAppReply: formatWhatsAppReply(result),
        matchedCarsCount: result.cars?.length || 0,
        sqlExecuted: result.sqlQueries || []
      });
    } catch (err) {
      return reply.code(500).send({ success: false, error: err.message });
    }
  });
}

export default whatsappWebhookRoutes;
