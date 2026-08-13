import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase client for MV3.
 *
 * ## Why this file exists at all
 *
 * Supabase's browser client defaults to `localStorage`, which an MV3 service
 * worker does not have. Left alone it either throws or silently keeps the
 * session in memory — and a worker that Chrome terminates whenever it feels
 * like it would then lose the user's session at random intervals, which reads
 * to the user as "it keeps signing me out".
 *
 * So the session goes in `chrome.storage.local`, and the client is constructed
 * **in the service worker**, not the side panel. Panels are destroyed on close;
 * the worker is the only context with a lifetime that resembles a session.
 */

/** A storage adapter over `chrome.storage.local`, matching Supabase's shape. */
const chromeStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    const stored = await chrome.storage.local.get(key);
    return (stored[key] as string | undefined) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    await chrome.storage.local.set({ [key]: value });
  },
  async removeItem(key: string): Promise<void> {
    await chrome.storage.local.remove(key);
  },
};

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] ?? '';
const SUPABASE_ANON_KEY = import.meta.env['VITE_SUPABASE_ANON_KEY'] ?? '';

/** True when accounts are configured. Signed-out try-on works regardless. */
export function isAuthConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

let client: SupabaseClient | null = null;

/**
 * The client. Construct once, in the service worker.
 *
 * @throws When Supabase is not configured. Callers should check
 *   `isAuthConfigured()` first — the whole signed-out path must keep working
 *   without this.
 */
export function getSupabase(): SupabaseClient {
  if (!isAuthConfigured()) {
    throw new Error('Supabase is not configured; set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY');
  }

  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: chromeStorageAdapter,
      // The worker has no window and cannot see a redirect fragment — we hand
      // the tokens over explicitly from launchWebAuthFlow instead.
      detectSessionInUrl: false,
      persistSession: true,
      autoRefreshToken: true,
      flowType: 'pkce',
    },
  });

  return client;
}
