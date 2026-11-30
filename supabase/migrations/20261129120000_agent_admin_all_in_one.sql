-- ==============================================================================
-- HARSHA CARS AI AGENT & ADMIN DASHBOARD: ALL-IN-ONE SQL SETUP & MIGRATION
-- Safe to run multiple times (idempotent) in the Supabase SQL Editor:
-- https://supabase.com/dashboard/project/qkriofsteqxccheavuot/editor
-- ==============================================================================

-- 1. Conversation Sessions Rollup Table
CREATE TABLE IF NOT EXISTS public.agent_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    channel VARCHAR(32) NOT NULL DEFAULT 'web',
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    buying_intent VARCHAR(32) NOT NULL DEFAULT 'other' CHECK (buying_intent IN ('other', 'low', 'medium', 'high', 'need_human_review')),
    intent_summary TEXT,
    intent_classified_at TIMESTAMPTZ,
    intent_model TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    total_messages INTEGER DEFAULT 0,
    total_cost_usd NUMERIC(12, 6) DEFAULT 0.000000,
    total_cost_inr NUMERIC(12, 4) DEFAULT 0.0000,
    total_input_tokens INTEGER DEFAULT 0,
    total_output_tokens INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    last_message TEXT,
    last_message_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- Upgrade existing agent_conversations rows if created before channel/status/user_id/intent existed
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS channel VARCHAR(32) NOT NULL DEFAULT 'web';
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'active';
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS buying_intent VARCHAR(32) NOT NULL DEFAULT 'other';
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS intent_summary TEXT;
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS intent_classified_at TIMESTAMPTZ;
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS intent_model TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_agent_conversations_buying_intent'
    ) THEN
        ALTER TABLE public.agent_conversations
            ADD CONSTRAINT chk_agent_conversations_buying_intent
            CHECK (buying_intent IN ('other', 'low', 'medium', 'high', 'need_human_review'));
    END IF;
END $$;

-- Backfill Instagram DM conversations whose session ID starts with 'ig_'
UPDATE public.agent_conversations
SET channel = 'instagram'
WHERE channel = 'web'
  AND id LIKE 'ig\_%' ESCAPE '\';

-- 2. Detailed Messages & Parallel Cost Execution Logs
CREATE TABLE IF NOT EXISTS public.agent_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id TEXT NOT NULL,
    user_id TEXT,
    channel VARCHAR(32) NOT NULL DEFAULT 'web',
    user_prompt TEXT NOT NULL,
    assistant_response TEXT,
    tool_calls JSONB DEFAULT '[]'::jsonb,
    tool_results JSONB DEFAULT '[]'::jsonb,
    matched_cars JSONB DEFAULT '[]'::jsonb,
    model TEXT NOT NULL DEFAULT 'deepseek/deepseek-v4.1-flash',
    provider TEXT NOT NULL DEFAULT 'openrouter',
    input_tokens INTEGER DEFAULT 0,
    output_tokens INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    cost_usd NUMERIC(12, 6) DEFAULT 0.000000,
    cost_inr NUMERIC(12, 4) DEFAULT 0.0000,
    duration_ms INTEGER DEFAULT 0,
    is_compacted BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- Upgrade existing agent_messages table
ALTER TABLE public.agent_messages ADD COLUMN IF NOT EXISTS is_compacted BOOLEAN DEFAULT false;
ALTER TABLE public.agent_messages ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE public.agent_messages ADD COLUMN IF NOT EXISTS channel VARCHAR(32) NOT NULL DEFAULT 'web';
-- Allow storing incoming DMs with NULL assistant_response when Instagram auto-reply is paused
ALTER TABLE public.agent_messages ALTER COLUMN assistant_response DROP NOT NULL;

-- Backfill Instagram DM message rows whose session_id starts with 'ig_'
UPDATE public.agent_messages
SET channel = 'instagram'
WHERE channel = 'web'
  AND session_id LIKE 'ig\_%' ESCAPE '\';

-- 3. Conversation Summaries Table (500 tokens cap per row)
CREATE TABLE IF NOT EXISTS public.agent_conversation_summaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0,
    message_count INTEGER NOT NULL DEFAULT 0,
    is_sealed BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 4. Storefront User Chat Messages Table (for paginated customer chat UI)
CREATE TABLE IF NOT EXISTS public.agent_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    session_id TEXT,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    cars JSONB DEFAULT '[]'::jsonb,
    sql_queries JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 5. Admin Dashboard Agent Settings Table
-- Stores auto-reply toggle, custom system prompt, extra instructions,
-- do's/don'ts lists, tone controls, temperature, and max_tokens.
CREATE TABLE IF NOT EXISTS public.agent_settings (
    tenant_id TEXT PRIMARY KEY DEFAULT 'harsha_cars',
    auto_reply_enabled BOOLEAN NOT NULL DEFAULT true,
    -- NULL means "use the built-in default template"
    system_prompt TEXT,
    extra_instructions TEXT NOT NULL DEFAULT '',
    dos JSONB NOT NULL DEFAULT '[]'::jsonb,
    donts JSONB NOT NULL DEFAULT '[]'::jsonb,
    tone JSONB NOT NULL DEFAULT '{}'::jsonb,
    temperature NUMERIC(3, 2) NOT NULL DEFAULT 0.35 CHECK (temperature >= 0 AND temperature <= 2),
    max_tokens INTEGER NOT NULL DEFAULT 150 CHECK (max_tokens BETWEEN 50 AND 4000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.agent_settings ADD COLUMN IF NOT EXISTS dos JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.agent_settings ADD COLUMN IF NOT EXISTS donts JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 6. Indexes for Real-Time Querying, Compaction, & Admin Dashboard Filters
CREATE INDEX IF NOT EXISTS idx_agent_conversations_last_at
    ON public.agent_conversations(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_channel_last_at
    ON public.agent_conversations(channel, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_buying_intent
    ON public.agent_conversations(buying_intent, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_user_id
    ON public.agent_conversations(user_id);

CREATE INDEX IF NOT EXISTS idx_agent_messages_session
    ON public.agent_messages(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session_created
    ON public.agent_messages(session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_created_at
    ON public.agent_messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_channel_created
    ON public.agent_messages(channel, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_model
    ON public.agent_messages(model);
CREATE INDEX IF NOT EXISTS idx_agent_messages_user_id
    ON public.agent_messages(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_compaction
    ON public.agent_messages(session_id, is_compacted, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_agent_conv_summaries_session
    ON public.agent_conversation_summaries(session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_agent_chat_messages_user_created
    ON public.agent_chat_messages(user_id, created_at DESC);

-- 7. Row Level Security (RLS) & Policies
ALTER TABLE public.agent_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_conversation_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on agent_conversations" ON public.agent_conversations;
CREATE POLICY "Allow all on agent_conversations"
    ON public.agent_conversations FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all on agent_messages" ON public.agent_messages;
CREATE POLICY "Allow all on agent_messages"
    ON public.agent_messages FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all on agent_conversation_summaries" ON public.agent_conversation_summaries;
CREATE POLICY "Allow all on agent_conversation_summaries"
    ON public.agent_conversation_summaries FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all on agent_chat_messages" ON public.agent_chat_messages;
CREATE POLICY "Allow all on agent_chat_messages"
    ON public.agent_chat_messages FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all on agent_settings" ON public.agent_settings;
CREATE POLICY "Allow all on agent_settings"
    ON public.agent_settings FOR ALL USING (true) WITH CHECK (true);

-- 8. Pre-aggregated Real-Time Summary View
CREATE OR REPLACE VIEW public.agent_cost_summary AS
SELECT
    COUNT(*) FILTER (WHERE assistant_response IS NOT NULL AND assistant_response <> '')::INTEGER AS total_ai_messages,
    COUNT(DISTINCT session_id)::INTEGER AS total_sessions,
    COALESCE(SUM(cost_usd), 0)::NUMERIC(12, 6) AS total_cost_usd,
    COALESCE(SUM(cost_inr), 0)::NUMERIC(12, 4) AS total_cost_inr,
    COALESCE(SUM(input_tokens), 0)::INTEGER AS total_input_tokens,
    COALESCE(SUM(output_tokens), 0)::INTEGER AS total_output_tokens,
    COALESCE(SUM(total_tokens), 0)::INTEGER AS total_tokens,
    COALESCE(AVG(duration_ms) FILTER (WHERE assistant_response IS NOT NULL AND assistant_response <> ''), 0)::INTEGER AS avg_duration_ms
FROM public.agent_messages;

-- 9. Site Contact Numbers (Admin-editable Calling & WhatsApp numbers on hero_content)
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS call_phone TEXT NOT NULL DEFAULT '+91 94882 12044';
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT NOT NULL DEFAULT '+91 94882 12044';
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS contact_name TEXT NOT NULL DEFAULT 'Harsha cars Tiruppur';
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS contact_location TEXT NOT NULL DEFAULT 'Tiruppur, Tamil Nadu';
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS contact_address TEXT NOT NULL DEFAULT '14, Avinashi Main Road, Gandhi Nagar, Tiruppur, Tamil Nadu - 641603';
ALTER TABLE public.hero_content ADD COLUMN IF NOT EXISTS contact_hours TEXT NOT NULL DEFAULT 'Open daily · 9:00 AM - 8:00 PM';
