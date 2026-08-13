import { z } from 'zod';

/**
 * Server environment.
 *
 * Parsed once at boot so a missing variable is a startup crash with a clear
 * message rather than a confusing 500 an hour later.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8787),

  // YouCam — secret, backend only.
  YOUCAM_API_KEY: z.string().optional(),
  YOUCAM_API_SECRET: z.string().optional(),
  YOUCAM_API_BASE_URL: z.string().url().default('https://yce-api-01.makeupar.com'),
  /** Standard Webhooks signing secret, `whsec_`-prefixed. */
  YOUCAM_WEBHOOK_SECRET: z.string().optional(),

  // Supabase — service-role key bypasses RLS, never leaves this process.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  /**
   * Anon key. Used to build clients that act *as the user*, so RLS applies.
   * Public by design — RLS is what protects the data.
   */
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('try-on-results'),

  // LLM fallback for size-chart parsing.
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default('claude-sonnet-5'),

  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:5173'),

  /** Public origin of this server, used to build the /scan URL clients load. */
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:8787'),
});

/**
 * A variable present but blank in .env (`SUPABASE_URL=`) arrives as `''`, not
 * `undefined` — so `.optional()` alone would reject it and refuse to boot.
 * Since .env.example ships every key with an empty value, that is the normal
 * state of a partially-configured environment, not an error.
 */
const withoutBlanks = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => value !== ''),
);

const parsed = envSchema.safeParse(withoutBlanks);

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
/** Storage rides on the same credentials, but is called out separately. */
export const hasStorageCredentials = hasSupabaseCredentials && Boolean(env.SUPABASE_STORAGE_BUCKET);
export const hasLlmCredentials = Boolean(env.ANTHROPIC_API_KEY);
export const hasWebhookSecret = Boolean(env.YOUCAM_WEBHOOK_SECRET);

/**
 * Startup configuration check.
 *
 * Storage gets special treatment. Without it, try-on previews still work
 * (they return an ephemeral URL) but nothing can be saved to the cart — the
 * `TryOnResult` type refuses it. That is a survivable dev environment and an
 * unacceptable production one, where users would hit a hard failure on the
 * single most important action in the product.
 *
 * So: loud in development, fatal in production.
 */
export function assertConfiguration(): void {
  const warn = (message: string): void => console.warn(`\x1b[33m[config] ${message}\x1b[0m`);

  if (!hasYouCamCredentials) {
    warn('YOUCAM_API_KEY is not set — every try-on will fail with InvalidAccessToken.');
  }

  if (!hasSupabaseCredentials) {
    warn('Supabase is not configured — body profiles and the cart are not persisted.');
  }

  if (!hasWebhookSecret) {
    warn(
      'YOUCAM_WEBHOOK_SECRET is not set — falling back to polling, which burns the shared per-IP rate limit.',
    );
  }

  if (!hasLlmCredentials) {
    warn('ANTHROPIC_API_KEY is not set — the size-chart fallback will fail on unsupported sites.');
  }

  if (!hasStorageCredentials) {
    const message =
      'Supabase Storage is not configured. Try-on results cannot be re-hosted, so previews will ' +
      'return an ephemeral YouCam URL that expires in 2 hours and NOTHING can be saved to the cart.';

    if (isProduction) {
      console.error(`\x1b[31m[config] FATAL: ${message}\x1b[0m`);
      console.error(
        '\x1b[31m[config] Refusing to start in production. Set SUPABASE_URL, ' +
          'SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.\x1b[0m',
      );
      process.exit(1);
    }

    warn(message);
    warn('This is tolerated in development only.');
  }
}
