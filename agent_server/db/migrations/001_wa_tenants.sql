-- WhatsApp Tech Provider tenants. Run in the Supabase SQL editor.
-- Writes require the service role key. The anon key used by the website cannot read these rows.

create table if not exists public.wa_tenants (
  id uuid primary key default gen_random_uuid(),
  owner_user_id text,
  waba_id text not null,
  phone_number_id text not null unique,
  business_id text,
  display_phone_number text,
  token_ciphertext text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.wa_webhook_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.wa_tenants (id) on delete set null,
  phone_number_id text,
  field text not null,
  message_id text,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create unique index if not exists wa_webhook_events_message_id_uidx
  on public.wa_webhook_events (message_id)
  where message_id is not null;

alter table public.wa_tenants enable row level security;
alter table public.wa_webhook_events enable row level security;
