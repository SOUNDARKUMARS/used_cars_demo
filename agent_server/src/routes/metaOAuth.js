import logger from '../utils/logger.js';
import env from '../config/env.js';
import { requireAdminAuth, extractBearerOrSessionToken, verifyAdminSessionToken } from '../utils/adminAuth.js';
import { escapeHtml, redactQuery } from '../meta/security.js';
import { claimSinglePendingOwner, consumeOnboardingState, createOnboardingState, hostedSignupUrl } from '../meta/onboardingState.js';
import { discoverAssets, exchangeCodeForToken, subscribeApp } from '../meta/graph.js';
import { listTenants, upsertTenant } from '../meta/tenants.js';
import { checkRateLimit } from '../meta/rateLimit.js';

function queryValue(query, ...keys) {
  for (const key of keys) {
    const raw = query?.[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;background:#0a0a0a;color:#e8e8e8;font-family:ui-sans-serif,system-ui,sans-serif">
  <main style="max-width:32rem;margin:12vh auto;padding:0 1.5rem">
    <h1 style="font-size:1.25rem;font-weight:600">${escapeHtml(title)}</h1>
    ${body}
    <p style="margin-top:2rem"><a href="/#/connect" style="color:#c0c0c0">Back to Connect</a></p>
  </main>
</body>
</html>`;
}

function html(reply, status, title, paragraphs) {
  const body = paragraphs.map((text) => `<p style="color:#bdbdbd;line-height:1.5">${escapeHtml(text)}</p>`).join('');
  return reply.code(status).type('text/html; charset=utf-8').send(page(title, body));
}

function ownerFromRequest(request) {
  const session = verifyAdminSessionToken(extractBearerOrSessionToken(request));
  if (session?.sub) return session.sub;
  if (request.headers['x-admin-key']) return 'admin-key';
  return 'admin';
}

export async function metaOAuthRoutes(fastify) {
  fastify.post('/v1/admin/meta/onboarding-link', { preHandler: requireAdminAuth }, async (request, reply) => {
    try {
      const { state, expiresAt } = createOnboardingState(ownerFromRequest(request));
      return { url: hostedSignupUrl(state), expiresAt };
    } catch (err) {
      return reply.code(503).send({ error: { code: 'NOT_CONFIGURED', message: err.message } });
    }
  });

  fastify.get('/v1/admin/meta/tenants', { preHandler: requireAdminAuth }, async (request, reply) => {
    try {
      return { tenants: await listTenants() };
    } catch (err) {
      return reply.code(503).send({ error: { code: 'TENANT_STORE', message: err.message } });
    }
  });

  fastify.get('/meta/oauth/callback', async (request, reply) => {
    const limit = checkRateLimit(`oauth:${request.ip || 'unknown'}`, { limit: 30, windowMs: 15 * 60 * 1000 });
    if (limit.blocked) {
      reply.header('Retry-After', String(limit.retryAfterSec));
      return html(reply, 429, 'Too many attempts', ['Wait a few minutes, then start Connect again.']);
    }

    logger.info({ query: redactQuery(request.query) }, 'meta oauth callback query');

    const error = queryValue(request.query, 'error');
    const errorDescription = queryValue(request.query, 'error_description', 'error_message');
    if (error) {
      return html(reply, 400, 'WhatsApp not connected', [errorDescription || 'Meta did not complete signup.']);
    }

    const code = queryValue(request.query, 'code');
    if (!code) {
      return html(reply, 400, 'WhatsApp not connected', ['Meta did not return an authorization code.']);
    }

    const state = queryValue(request.query, 'state');
    let ownerUserId = null;
    let correlation = 'unassigned';
    if (state) {
      const consumed = consumeOnboardingState(state);
      if (!consumed.ok) {
        return html(reply, 400, 'WhatsApp not connected', ['This signup link expired or was already used. Start again from Connect.']);
      }
      ownerUserId = consumed.ownerUserId;
      correlation = consumed.reason;
    } else {
      const claimed = claimSinglePendingOwner();
      if (claimed.ok) {
        ownerUserId = claimed.ownerUserId;
        correlation = claimed.reason;
      }
      logger.info({ correlation, statePresent: false }, 'hosted signup returned no state');
    }

    try {
      const businessToken = await exchangeCodeForToken(code);
      const assets = await discoverAssets(businessToken, {
        wabaId: queryValue(request.query, 'waba_id', 'wabaId'),
        phoneNumberId: queryValue(request.query, 'phone_number_id', 'phoneNumberId'),
        businessId: queryValue(request.query, 'business_id', 'businessId'),
        displayPhoneNumber: queryValue(request.query, 'display_phone_number', 'displayPhoneNumber')
      });

      const saved = [];
      let subscriptionFailed = false;
      for (const asset of assets) {
        let status = 'active';
        try {
          await subscribeApp(asset.wabaId, businessToken);
        } catch (err) {
          status = 'subscription_failed';
          subscriptionFailed = true;
          logger.error({ message: err.message, wabaId: asset.wabaId }, 'subscribed_apps failed');
        }
        const tenant = await upsertTenant({
          ownerUserId,
          wabaId: asset.wabaId,
          phoneNumberId: asset.phoneNumberId,
          businessId: asset.businessId,
          displayPhoneNumber: asset.displayPhoneNumber,
          businessToken,
          status
        });
        saved.push({ ...tenant, source: asset.source });
      }

      logger.info(
        {
          correlation,
          phones: saved.map((row) => row.phone_number_id),
          source: saved[0]?.source
        },
        'whatsapp tenant upserted'
      );

      const lines = saved.map((row) => `Phone number id ${row.phone_number_id} is saved${row.display_phone_number ? ` (${row.display_phone_number})` : ''}.`);
      if (!ownerUserId) {
        lines.push('Meta did not return a state value, so this number is not tied to a login. Start the link from Connect while signed in, and only one signup at a time.');
      }
      if (subscriptionFailed) {
        lines.push('The number is saved, but subscribing this app to the WhatsApp account failed.');
      }
      return html(reply, 200, 'WhatsApp connected', lines);
    } catch (err) {
      logger.error({ message: err.message, subcode: err.summary?.error_subcode || null }, 'meta onboarding failed');
      return html(reply, err.status || 500, 'WhatsApp not connected', [err.message || 'Meta signup could not be finished.']);
    }
  });
}

export default metaOAuthRoutes;
