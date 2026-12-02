import env from '../config/env.js';
import logger from '../utils/logger.js';
import { timingSafeEqualString, verifyHubSignature } from '../meta/security.js';
import { checkRateLimit } from '../meta/rateLimit.js';
import { enqueue } from '../meta/queue.js';
import { processWebhookBody } from '../meta/webhookProcessor.js';

export async function metaWebhookRoutes(fastify) {
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    done(null, body);
  });

  fastify.get('/meta/webhook', async (request, reply) => {
    const mode = request.query['hub.mode'];
    const token = request.query['hub.verify_token'];
    const challenge = request.query['hub.challenge'];
    if (mode === 'subscribe' && typeof token === 'string' && typeof challenge === 'string' && timingSafeEqualString(token, env.META_WEBHOOK_VERIFY_TOKEN)) {
      return reply.code(200).type('text/plain').send(challenge);
    }
    return reply.code(403).type('text/plain').send('Forbidden');
  });

  fastify.post('/meta/webhook', async (request, reply) => {
    const limit = checkRateLimit(`webhook:${request.ip || 'unknown'}`, { limit: 300, windowMs: 60 * 1000 });
    if (limit.blocked) {
      reply.header('Retry-After', String(limit.retryAfterSec));
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many webhook requests' } });
    }

    if (!env.META_APP_SECRET) {
      return reply.code(503).send({ error: { code: 'NOT_CONFIGURED', message: 'Meta app secret is not configured' } });
    }

    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.from(request.body || '');
    if (!verifyHubSignature(request.headers['x-hub-signature-256'], raw, env.META_APP_SECRET)) {
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Invalid signature' } });
    }

    enqueue(async () => {
      let body;
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch {
        logger.error('whatsapp webhook body was not json');
        return;
      }
      await processWebhookBody(body);
    });
    return reply.code(200).send('OK');
  });
}

export default metaWebhookRoutes;
