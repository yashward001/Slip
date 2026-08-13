import type { Session } from '@supabase/supabase-js';
import { getSupabase, isAuthConfigured } from '../lib/supabase.js';

/**
 * Sign-in for an MV3 extension.
 *
 * ## Why `launchWebAuthFlow` and not a magic link
 *
 * A magic link opens the user's mail client, then a browser tab. Getting the
 * resulting session *back into a side panel* needs a redirect page you host,
 * which receives tokens in a URL fragment and forwards them to the extension —
 * a custom token hand-off surface you then have to secure.
 *
 * `chrome.identity.launchWebAuthFlow` is built for exactly this: Chrome opens
 * the provider's flow in a managed window, watches for a redirect to
 * `https://<extension-id>.chromiumapp.org/`, and hands the URL straight back.
 * No page to host, no hand-off to secure.
 *
 * The cost is one setup step that silently breaks a fresh clone: the
 * `chromiumapp.org` callback must be registered in the Supabase dashboard.
 * See the README.
 *
 * Email+password exists as a secondary path so there is a documented test
 * account for anyone who cannot complete an OAuth flow. Magic link is
 * deliberately not implemented.
 */

/** Chrome's per-extension callback origin. */
export function redirectUrl(): string {
  return chrome.identity.getRedirectURL();
}

/** Extract tokens from the callback URL. Supabase returns them in the fragment. */
function tokensFromCallback(callbackUrl: string): { access: string; refresh: string } | null {
  const url = new URL(callbackUrl);

  // Fragment first (implicit), then query (PKCE error responses land here).
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const access = fragment.get('access_token') ?? url.searchParams.get('access_token');
  const refresh = fragment.get('refresh_token') ?? url.searchParams.get('refresh_token');

  if (!access || !refresh) return null;
  return { access, refresh };
}

/**
 * Sign in with Google.
 *
 * `skipBrowserRedirect` matters: without it the client tries to navigate the
 * worker's non-existent window instead of handing us a URL to open.
 */
export async function signInWithGoogle(): Promise<Session> {
  if (!isAuthConfigured()) {
    throw new Error('Accounts are not configured in this build.');
  }

  const supabase = getSupabase();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: redirectUrl(),
      skipBrowserRedirect: true,
    },
  });

  if (error || !data.url) {
    throw new Error(`Could not start sign-in: ${error?.message ?? 'no authorization URL'}`);
  }

  const callbackUrl = await chrome.identity.launchWebAuthFlow({
    url: data.url,
    interactive: true,
  });

  if (!callbackUrl) {
    // The user closed the window. Not an error worth a red toast.
    throw new Error('Sign-in was cancelled.');
  }

  const tokens = tokensFromCallback(callbackUrl);
  if (!tokens) {
    throw new Error(
      'Sign-in did not return a session. Check that the extension redirect URL is registered in Supabase.',
    );
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
    access_token: tokens.access,
    refresh_token: tokens.refresh,
  });

  if (sessionError || !sessionData.session) {
    throw new Error(`Could not store the session: ${sessionError?.message ?? 'unknown'}`);
  }

  return sessionData.session;
}

/** Email + password. Secondary path, and how the documented test account works. */
export async function signInWithPassword(email: string, password: string): Promise<Session> {
  if (!isAuthConfigured()) throw new Error('Accounts are not configured in this build.');

  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(error?.message ?? 'Sign-in failed.');

  return data.session;
}

export async function signOut(): Promise<void> {
  if (!isAuthConfigured()) return;
  await getSupabase().auth.signOut();
}

/**
 * The current session, refreshed if needed.
 *
 * Returns null rather than throwing when signed out — that is the normal state
 * for most of this extension's surface area, not an error.
 */
export async function currentSession(): Promise<Session | null> {
  if (!isAuthConfigured()) return null;

  const { data } = await getSupabase().auth.getSession();
  return data.session;
}

/** The access token, for `Authorization: Bearer` on our own API. */
export async function currentAccessToken(): Promise<string | null> {
  return (await currentSession())?.access_token ?? null;
}
