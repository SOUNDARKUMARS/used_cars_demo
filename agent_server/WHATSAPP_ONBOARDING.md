# WhatsApp tenant onboarding

Business owners start from the admin **Connect** tab. That calls `POST /v1/admin/meta/onboarding-link`, which appends a signed, 15-minute, single-use `state` to the Meta-hosted signup link. The base link (app id, config id, extras, redirect URI) is not otherwise changed.

Meta redirects the browser to `GET /meta/oauth/callback`. The server logs every query key, redacts `code` and `state`, exchanges the code, subscribes the app to the customer's WABA, and upserts `wa_tenants` on `phone_number_id`. Coexistence numbers are not sent to `/register`.

## Env vars

Set these in `agent_server/.env`. Do not commit the values.

- `META_APP_ID`
- `META_APP_SECRET`
- `META_WEBHOOK_VERIFY_TOKEN`
- `TOKEN_ENCRYPTION_KEY` (any long random string; the server hashes it to an AES-256-GCM key)
- `META_REDIRECT_URI` (must match the hosted link exactly)
- `META_HOSTED_SIGNUP_URL` (the hosted link without `state`)
- `SUPABASE_SERVICE_ROLE_KEY` (required to insert tenants; the anon key cannot write these tables)

## Database

Run `db/migrations/001_wa_tenants.sql` in the Supabase SQL editor before the first signup. Row level security is on and there is no anon policy.

## Meta dashboard

- Facebook Login for Business > Valid OAuth Redirect URIs: `https://dentists-denver-ctrl-sparc.trycloudflare.com/meta/oauth/callback`
- Allowed domain: `dentists-denver-ctrl-sparc.trycloudflare.com`
- WhatsApp > Configuration > Callback URL: `https://dentists-denver-ctrl-sparc.trycloudflare.com/meta/webhook`
- Verify token: the value of `META_WEBHOOK_VERIFY_TOKEN`
- Webhook fields: `messages`, `account_update`, `history`, `smb_app_state_sync`, `smb_message_echoes`

The Cloudflare quick tunnel in front of the admin app (port 5180) proxies `/meta` to the agent server on port 4001. Restarting `cloudflared` changes the hostname, and both Meta settings have to be updated.

## Local test

1. `cd agent_server && npm run dev`
2. `cd insta_agent_admin && npm run dev`
3. `cloudflared tunnel --url http://localhost:5180`
4. Sign in to the admin, open **Connect**, and use **Connect WhatsApp**.
5. After Meta redirects, the browser should show "WhatsApp connected" and the tenant should list a phone number id.

Inbound text messages get one auto-reply. That only works inside the 24-hour window opened by the customer's message. Message echoes are stored and are not answered, so the reply does not loop.

## Assumptions

- Asset ids are not guaranteed on the redirect. When `waba_id` and `phone_number_id` are missing, the server calls `GET /debug_token` and reads `granular_scopes` where `scope` is `whatsapp_business_management`, then `GET /{waba-id}/phone_numbers` and `GET /{waba-id}?fields=owner_business_info`.
- Meta's hosted Embedded Signup docs do not say the `business.facebook.com/.../onboard/` URL forwards `state`. Standard Facebook Login does. This server sends `state` and accepts it when it comes back. If the callback log shows no `state`, the server binds the number only when exactly one unused signup intent exists. Two signups at once stay unassigned. The reliable alternative is the JavaScript SDK flow on a logged-in page, which returns the code and asset ids to that same window.
- Webhook processing is an in-process queue, not a separate worker. A process restart can drop a job that was already acknowledged with HTTP 200.
- Coexistence field names were checked against Meta's "Onboard WhatsApp Business app users" document: `history`, `smb_app_state_sync` (contacts in `state_sync`), `smb_message_echoes` (echoes in `message_echoes`), plus `account_update` and the standard `messages` / `statuses` payloads.
