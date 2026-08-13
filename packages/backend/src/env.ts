import { z } from 'zod';

/**
 * Server environment.
 *
 * Parsed once at boot so a missing variable is a startup crash with a clear
 * message rather than a confusing 500 an hour later. Secrets are validated
 * lazily via the `has*` helpers — the server still boots without a YouCam key
 * so the mock routes remain usable during the scaffold phase.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8787),

  // YouCam — secret, backend only. Optional until the real client is wired.
  YOUCAM_API_KEY: z.string().optional(),
  YOUCAM_API_SECRET: z.string().optional(),
  YOUCAM_API_BASE_URL: z.string().url().optional(),

  // Supabase — service-role key bypasses RLS, never leaves this process.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),

  // LLM fallback for size-chart parsing.
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default('claude-sonnet-5'),

  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:5173'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('[env] Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;

export const isProduction = env.NODE_ENV === 'production';

/** Origins permitted to call this API, plus any chrome-extension:// origin. */
export const corsOrigins = env.CORS_ALLOWED_ORIGINS.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export const hasYouCamCredentials = Boolean(env.YOUCAM_API_KEY && env.YOUCAM_API_BASE_URL);
export const hasSupabaseCredentials = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
export const hasLlmCredentials = Boolean(env.ANTHROPIC_API_KEY);
