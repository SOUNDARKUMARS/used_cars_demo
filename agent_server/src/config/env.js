import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load agent_server .env first, then parent site .env as fallback
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const rawOpenRouterKey =
  process.env.OPENROUTER_API_KEY ||
  process.env.LLM_API_KEY ||
  process.env.VITE_OPENROUTER_API_KEY ||
  '';

const rawSupabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  '';

const rawSupabaseKey =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  '';

const envSchema = z.object({
  PORT: z.coerce.number().default(4001),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.string().default('development'),
  SUPABASE_URL: z.string().min(1, 'SUPABASE_URL must be provided in .env'),
  SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY must be provided in .env'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(process.env.SUPABASE_SERVICE_ROLE_KEY || ''),
  DATABASE_URL: z.string().optional().default(process.env.DATABASE_URL || ''),
  OPENROUTER_API_KEY: z.string().min(1, 'OPENROUTER_API_KEY must be provided in .env'),
  AGENT_MODEL: z.string().default(process.env.AGENT_MODEL || 'deepseek/deepseek-v4.1-flash'),
  CLASSIFIER_MODEL: z.string().default(process.env.CLASSIFIER_MODEL || 'upstage/solar-mini-4-5'),
  MAX_TOKENS: z.coerce.number().default(Number(process.env.MAX_TOKENS || 150)),
  TEMPERATURE: z.coerce.number().default(Number(process.env.TEMPERATURE || 0.35)),
  ADMIN_USERNAME: z.string().optional().default(process.env.ADMIN_USERNAME || ''),
  ADMIN_PASSWORD: z.string().optional().default(process.env.ADMIN_PASSWORD || ''),
  ADMIN_API_KEY: z.string().min(16, 'ADMIN_API_KEY (min 16 chars) must be set in .env'),
  ADMIN_SESSION_SECRET: z.string().optional().default(process.env.ADMIN_SESSION_SECRET || ''),
  CRON_SECRET: z.string().optional().default(process.env.CRON_SECRET || ''),
  DEFAULT_TENANT_ID: z.string().min(1).default(process.env.DEFAULT_TENANT_ID || 'harsha_cars'),
  OPENAI_API_KEY: z.string().optional().default(process.env.OPENAI_API_KEY || process.env.VITE_OPENAI_API_KEY || ''),
  INSTAGRAM_PAGE_ACCESS_TOKEN: z.string().optional().default(process.env.INSTAGRAM_PAGE_ACCESS_TOKEN || process.env.INSTAGRAM_USER_ACCESS_TOKEN || ''),
  INSTAGRAM_VERIFY_TOKEN: z.string().optional().default(process.env.INSTAGRAM_VERIFY_TOKEN || 'harsha_ig_verify_token_2026'),
  INSTAGRAM_APP_SECRET: z.string().optional().default(process.env.INSTAGRAM_APP_SECRET || ''),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(process.env.WHATSAPP_ACCESS_TOKEN || ''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(process.env.WHATSAPP_PHONE_NUMBER_ID || ''),
  WHATSAPP_VERIFY_TOKEN: z.string().optional().default(process.env.WHATSAPP_VERIFY_TOKEN || 'harsha_wa_verify_token_2026'),
  WHATSAPP_APP_SECRET: z.string().optional().default(process.env.WHATSAPP_APP_SECRET || ''),
  META_APP_ID: z.string().optional().default(process.env.META_APP_ID || ''),
  META_APP_SECRET: z.string().optional().default(process.env.META_APP_SECRET || ''),
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional().default(process.env.META_WEBHOOK_VERIFY_TOKEN || ''),
  TOKEN_ENCRYPTION_KEY: z.string().optional().default(process.env.TOKEN_ENCRYPTION_KEY || ''),
  META_REDIRECT_URI: z.string().optional().default(process.env.META_REDIRECT_URI || ''),
  META_HOSTED_SIGNUP_URL: z.string().optional().default(process.env.META_HOSTED_SIGNUP_URL || '')
});

const parsed = envSchema.safeParse({
  PORT: process.env.PORT,
  HOST: process.env.HOST,
  NODE_ENV: process.env.NODE_ENV,
  SUPABASE_URL: rawSupabaseUrl,
  SUPABASE_ANON_KEY: rawSupabaseKey,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  DATABASE_URL: process.env.DATABASE_URL,
  OPENROUTER_API_KEY: rawOpenRouterKey,
  AGENT_MODEL: process.env.AGENT_MODEL,
  CLASSIFIER_MODEL: process.env.CLASSIFIER_MODEL,
  MAX_TOKENS: process.env.MAX_TOKENS,
  TEMPERATURE: process.env.TEMPERATURE,
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_API_KEY: process.env.ADMIN_API_KEY,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  CRON_SECRET: process.env.CRON_SECRET,
  DEFAULT_TENANT_ID: process.env.DEFAULT_TENANT_ID,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || process.env.VITE_OPENAI_API_KEY,
  INSTAGRAM_PAGE_ACCESS_TOKEN: process.env.INSTAGRAM_PAGE_ACCESS_TOKEN || process.env.INSTAGRAM_USER_ACCESS_TOKEN,
  INSTAGRAM_VERIFY_TOKEN: process.env.INSTAGRAM_VERIFY_TOKEN,
  INSTAGRAM_APP_SECRET: process.env.INSTAGRAM_APP_SECRET,
  WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
  WHATSAPP_VERIFY_TOKEN: process.env.WHATSAPP_VERIFY_TOKEN,
  WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
  META_APP_ID: process.env.META_APP_ID,
  META_APP_SECRET: process.env.META_APP_SECRET,
  META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
  TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  META_REDIRECT_URI: process.env.META_REDIRECT_URI,
  META_HOSTED_SIGNUP_URL: process.env.META_HOSTED_SIGNUP_URL
});

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ');
  throw new Error(`Environment validation failed: ${issues}`);
}

export const env = parsed.data;
export default env;
