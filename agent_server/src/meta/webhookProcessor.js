import logger from '../utils/logger.js';
import { findTenantByPhoneNumberId, recordEventOnce } from './tenants.js';
import { sendText } from './graph.js';

const AUTO_REPLY = 'Thanks, we received your message.';

/**
 * Flattens a WhatsApp webhook into events.
 * Coexistence field names confirmed against Meta's
 * "Onboard WhatsApp Business app users" doc (Dec 2026):
 * messages, statuses, history, smb_app_state_sync (array key state_sync),
 * smb_message_echoes (array key message_echoes), account_update.
 */
export function collectEvents(body) {
  const events = [];
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const field = change?.field || 'unknown';
      const value = change?.value || {};
      const phoneNumberId = value?.metadata?.phone_number_id || '';
      const base = { field, phoneNumberId, wabaId: entry?.id || '', payload: change };

      if (field === 'messages') {
        for (const message of value.messages || []) {
          events.push({
            ...base,
            kind: 'message',
            messageId: message.id || '',
            from: message.from || '',
            text: message.type === 'text' ? message.text?.body || '' : ''
          });
        }
        for (const status of value.statuses || []) {
          events.push({
            ...base,
            kind: 'status',
            messageId: status.id ? `${status.id}:${status.status || ''}` : '',
            from: status.recipient_id || '',
            text: ''
          });
        }
        continue;
      }

      if (field === 'smb_message_echoes') {
        for (const echo of value.message_echoes || []) {
          events.push({
            ...base,
            kind: 'echo',
            messageId: echo.id || '',
            from: echo.from || '',
            text: echo.type === 'text' ? echo.text?.body || '' : ''
          });
        }
        continue;
      }

      if (field === 'history') {
        const chunks = value.history || [];
        let anyMessage = false;
        chunks.forEach((chunk, index) => {
          const meta = chunk?.metadata || {};
          for (const thread of chunk.threads || []) {
            for (const message of thread.messages || []) {
              anyMessage = true;
              events.push({
                ...base,
                kind: 'history',
                messageId: message.id || '',
                from: message.from || '',
                text: message.type === 'text' ? message.text?.body || '' : ''
              });
            }
          }
          if (!chunk.threads) {
            events.push({
              ...base,
              kind: 'history',
              messageId: `history:${phoneNumberId}:${meta.phase ?? index}:${meta.chunk_order ?? index}`,
              from: '',
              text: ''
            });
          }
        });
        if (!anyMessage && chunks.length === 0) {
          events.push({ ...base, kind: 'history', messageId: '', from: '', text: '' });
        }
        continue;
      }

      if (field === 'smb_app_state_sync') {
        const contacts = value.state_sync || [];
        if (contacts.length === 0) {
          events.push({ ...base, kind: 'contact_sync', messageId: '', from: '', text: '' });
        }
        contacts.forEach((item, index) => {
          const phone = item?.contact?.phone_number || '';
          events.push({
            ...base,
            kind: 'contact_sync',
            messageId: `contact:${phoneNumberId}:${item?.action || ''}:${phone}:${item?.metadata?.timestamp || index}`,
            from: phone,
            text: item?.contact?.full_name || ''
          });
        });
        continue;
      }

      events.push({
        ...base,
        kind: field === 'account_update' ? 'account_update' : 'other',
        messageId: '',
        from: '',
        text: ''
      });
    }
  }
  return events;
}

export async function processWebhookBody(body) {
  const events = collectEvents(body);
  for (const event of events) {
    const tenant = event.phoneNumberId ? await findTenantByPhoneNumberId(event.phoneNumberId) : null;
    const fresh = await recordEventOnce({
      phoneNumberId: event.phoneNumberId,
      tenantId: tenant?.id || null,
      field: event.field,
      messageId: event.messageId,
      payload: event.payload
    });
    logger.info(
      {
        field: event.field,
        kind: event.kind,
        phoneNumberId: event.phoneNumberId || undefined,
        fresh,
        tenant: Boolean(tenant)
      },
      'whatsapp webhook event'
    );
    if (!fresh || event.kind !== 'message' || !event.text || !tenant?.businessToken || !event.from) continue;
    // Free-form replies are only valid inside the 24-hour customer care window.
    // This reply is sent because the customer just messaged, which opens that window.
    try {
      await sendText(tenant, event.from, AUTO_REPLY, { token: tenant.businessToken });
    } catch (err) {
      logger.error({ message: err.message, phoneNumberId: event.phoneNumberId }, 'auto-reply failed');
    }
  }
}
