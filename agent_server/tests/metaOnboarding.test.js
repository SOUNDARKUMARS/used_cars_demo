import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { buildApp } from '../src/server.js';
import env from '../src/config/env.js';
import {
  encryptToken,
  decryptToken,
  redactQuery,
  shouldRetryWithRedirectUri,
  verifyHubSignature
} from '../src/meta/security.js';
import { collectEvents } from '../src/meta/webhookProcessor.js';
import {
  claimSinglePendingOwner,
  consumeOnboardingState,
  createOnboardingState,
  resetOnboardingStates
} from '../src/meta/onboardingState.js';
import { exchangeCodeForToken } from '../src/meta/graph.js';
import { resetRateLimits } from '../src/meta/rateLimit.js';

describe('meta onboarding helpers', () => {
  before(() => {
    resetOnboardingStates();
    resetRateLimits();
  });

  test('redacts secrets and keeps the other query keys', () => {
    const redacted = redactQuery({
      code: 'abc',
      state: 'signed',
      waba_id: '123',
      error_subcode: '36008'
    });
    assert.deepEqual(redacted.code, { redacted: true, length: 3 });
    assert.equal(redacted.waba_id, '123');
    assert.equal(redacted.error_subcode, '36008');
  });

  test('retries token exchange only for redirect_uri mismatch', () => {
    assert.equal(shouldRetryWithRedirectUri({ error: { error_subcode: 36008, message: 'nope' } }), true);
    assert.equal(shouldRetryWithRedirectUri({ error: { message: 'Error validating verification code' } }), false);
  });

  test('round-trips the business token with AES-GCM', () => {
    const encoded = encryptToken('business-token');
    assert.notEqual(encoded, 'business-token');
    assert.equal(decryptToken(encoded), 'business-token');
  });

  test('state is single-use and an absent state can claim one pending owner', () => {
    const first = createOnboardingState('owner-a');
    assert.equal(consumeOnboardingState(first.state).ownerUserId, 'owner-a');
    assert.equal(consumeOnboardingState(first.state).ok, false);

    resetOnboardingStates();
    createOnboardingState('only-owner');
    assert.equal(claimSinglePendingOwner().ownerUserId, 'only-owner');
    assert.equal(claimSinglePendingOwner().ok, false);

    resetOnboardingStates();
    createOnboardingState('a');
    createOnboardingState('b');
    assert.equal(claimSinglePendingOwner().reason, 'ambiguous');
  });

  test('collects inbound messages, statuses, echoes, history, and contacts', () => {
    const events = collectEvents({
      entry: [
        {
          id: 'waba',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'phone' },
                messages: [{ id: 'm1', from: '1555', type: 'text', text: { body: 'hi' } }],
                statuses: [{ id: 'm1', status: 'read', recipient_id: '1555' }]
              }
            },
            {
              field: 'smb_message_echoes',
              value: {
                metadata: { phone_number_id: 'phone' },
                message_echoes: [{ id: 'e1', from: '1555', type: 'text', text: { body: 'echo' } }]
              }
            },
            {
              field: 'history',
              value: {
                metadata: { phone_number_id: 'phone' },
                history: [{ metadata: { phase: 0, chunk_order: 1 }, threads: [{ messages: [{ id: 'h1', from: '1555', type: 'text', text: { body: 'old' } }] }] }]
              }
            },
            {
              field: 'smb_app_state_sync',
              value: {
                metadata: { phone_number_id: 'phone' },
                state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Ada', phone_number: '1555' }, metadata: { timestamp: '1' } }]
              }
            }
          ]
        }
      ]
    });
    assert.deepEqual(events.map((event) => event.kind), ['message', 'status', 'echo', 'history', 'contact_sync']);
    assert.equal(events[0].text, 'hi');
    assert.equal(events[4].field, 'smb_app_state_sync');
  });

  test('exchanges the code again when Meta reports redirect_uri mismatch', async () => {
    let calls = 0;
    let retried = false;
    const fetchImpl = async (url) => {
      calls += 1;
      const withRedirect = String(url).includes('redirect_uri=');
      if (withRedirect) retried = true;
      if (!withRedirect) {
        return {
          ok: false,
          json: async () => ({ error: { message: 'redirect_uri mismatch', code: 100, error_subcode: 36008 } })
        };
      }
      return { ok: true, json: async () => ({ access_token: 'biz-token' }) };
    };
    const token = await exchangeCodeForToken('auth-code', { fetchImpl, redirectUri: 'https://example.com/meta/oauth/callback' });
    assert.equal(token, 'biz-token');
    assert.equal(calls, 2);
    assert.equal(retried, true);
  });
});

describe('meta webhook route', () => {
  let app;

  before(async () => {
    app = await buildApp();
  });

  after(async () => {
    await app.close();
  });

  test('rejects a missing signature and accepts a valid one', async () => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const bad = await app.inject({
      method: 'POST',
      url: '/meta/webhook',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=nope' },
      payload: raw
    });
    assert.equal(bad.statusCode, env.META_APP_SECRET ? 403 : 503);

    if (!env.META_APP_SECRET) return;
    const signature = `sha256=${crypto.createHmac('sha256', env.META_APP_SECRET).update(raw).digest('hex')}`;
    assert.equal(verifyHubSignature(signature, Buffer.from(raw), env.META_APP_SECRET), true);
    const ok = await app.inject({
      method: 'POST',
      url: '/meta/webhook',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      payload: raw
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.body, 'OK');
  });

  test('verification handshake echoes the challenge', async () => {
    if (!env.META_WEBHOOK_VERIFY_TOKEN) return;
    const res = await app.inject({
      method: 'GET',
      url: `/meta/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.META_WEBHOOK_VERIFY_TOKEN)}&hub.challenge=99`
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, '99');
  });
});
