import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, hasSupabaseCredentials } from '../env.js';

/**
 * Server-side Supabase client.
 *
 * Wiring only — no queries live here. Route handlers own their own data
 * access, and the fit/VTO logic never touches the database directly.
 *
 * This client uses the SERVICE ROLE key, which bypasses every RLS policy.
 * That is correct for a trusted backend but means authorization is entirely
 * our responsibility on this side: always scope queries by the authenticated
 * user id, never by a user id taken from the request body.
 *
 * TODO(db): add auth-token verification middleware so routes can derive the
 * caller's user id from a Supabase JWT rather than trusting the client.
 */

let client: SupabaseClient | null = null;

/**
 * Lazily construct the client so the server can boot without Supabase
 * configured — the mock routes do not need it.
 *
 * @throws If called without SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY set.
 */
export function getSupabase(): SupabaseClient {
  if (!hasSupabaseCredentials) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env',
    );
  }

  client ??= createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: {
      // A server has no session to persist or refresh.
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return client;
}

/** True when the server has enough config to reach Supabase. */
export function isConfigured(): boolean {
  return hasSupabaseCredentials;
}

/**
 * Network-level failures, which say nothing about the request.
 *
 * undici surfaces a dropped connection as `TypeError: fetch failed`, and
 * supabase-js passes that through as an ordinary error — indistinguishable at
 * the call site from a constraint violation or a bad column. They deserve
 * opposite treatment: one is worth retrying, the other never is.
 */
function isTransient(message: string | undefined): boolean {
  if (!message) return false;
  return /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network/i.test(message);
}

/**
 * Run a Supabase call, retrying once if the network dropped it.
 *
 * A single blip between here and Supabase lost a cart write outright — the
 * user saw "Failed to add cart item: TypeError: fetch failed" for an item that
 * was perfectly valid. One retry covers the overwhelmingly common case of a
 * connection being reused just as it closed.
 *
 * Deliberately not a general retry loop: anything Postgres actually rejected
 * will be rejected again, and retrying a write that may have landed is how
 * duplicates are made. Only transport failures qualify, and only once.
 */
export async function withRetry<T extends { error: { message: string } | null }>(
  operation: () => PromiseLike<T>,
  label: string,
): Promise<T> {
  const first = await operation();
  if (!first.error || !isTransient(first.error.message)) return first;

  console.warn(`[slip/db] ${label} hit a network error, retrying once: ${first.error.message}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
  return operation();
}
