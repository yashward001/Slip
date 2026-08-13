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
