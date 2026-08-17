import type { Context, MiddlewareHandler } from 'hono';
import { createClient } from '@supabase/supabase-js';
import { env, hasSupabaseCredentials } from '../env.js';
import { errorResponse } from './errors.js';

/**
 * Authentication.
 *
 * ## Where the boundary sits
 *
 * Auth gates **saving**, not trying on. A signed-out visitor can detect a
 * product, scan their body, and see a full try-on composite — the entire core
 * experience — and only hits a wall when they try to keep something.
 *
 * That is not only a product decision. It lines up exactly with the durability
 * boundary `TryOnResult` already draws: an `'ephemeral'` result is the
 * signed-out path and a `'persisted'` one requires somewhere to persist *to*,
 * which means a user. One rule, enforced in one place, rather than two that
 * can drift apart.
 *
 * So: `requireAuth` goes on the cart routes only. `optionalAuth` goes
 * everywhere else, attaching a user when there is one and shrugging when there
 * is not.
 */

/** What a verified caller looks like to a route handler. */
export interface AuthUser {
  id: string;
  email: string | null;
}

declare module 'hono' {
  interface ContextVariableMap {
    /** Set by `optionalAuth`/`requireAuth`. Null when signed out. */
    user: AuthUser | null;
    /** The caller's raw access token, for building a user-scoped client. */
    accessToken: string | null;
  }
}

function bearerToken(c: Context): string | null {
  const header = c.req.header('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Verify a Supabase access token.
 *
 * Delegates to Supabase rather than verifying the JWT locally: local
 * verification would keep working for a token that has been revoked, and
 * revocation is the whole point of being able to sign someone out.
 */
export type VerifyResult =
  | { ok: true; user: AuthUser }
  /** The token is genuinely bad: expired, malformed, or revoked. */
  | { ok: false; reason: 'invalid' }
  /** We could not reach Supabase to ask. Says nothing about the token. */
  | { ok: false; reason: 'unavailable' };

/**
 * Verified tokens, briefly.
 *
 * Every authed request used to cost a round trip to Supabase's auth endpoint,
 * which is rate-limited — so a burst of legitimate requests started coming
 * back as failures partway through, and those failures were indistinguishable
 * from a bad token.
 *
 * A short TTL collapses bursts to one call while keeping revocation prompt
 * enough: signing out takes effect within a minute rather than instantly, and
 * that is the right trade against turning throttling into spurious logouts.
 */
const CACHE_TTL_MS = 60_000;
const verified = new Map<string, { user: AuthUser; expiresAt: number }>();

export async function verifyToken(token: string): Promise<VerifyResult> {
  if (!hasSupabaseCredentials) return { ok: false, reason: 'unavailable' };

  const hit = verified.get(token);
  if (hit && hit.expiresAt > Date.now()) return { ok: true, user: hit.user };
  if (hit) verified.delete(token);

  const client = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let data: Awaited<ReturnType<typeof client.auth.getUser>>['data'];
  let error: Awaited<ReturnType<typeof client.auth.getUser>>['error'];
  try {
    ({ data, error } = await client.auth.getUser(token));
  } catch (e) {
    // A thrown error is the network, never the token.
    console.warn('[slip/auth] could not reach Supabase to verify a token:', (e as Error).message);
    return { ok: false, reason: 'unavailable' };
  }

  if (error) {
    /**
     * Only 401 and 403 mean the token is bad. A 429 or a 5xx means we could
     * not check — and answering "your session expired" to a throttled request
     * signs people out for reasons that have nothing to do with them.
     */
    const status = error.status ?? 0;
    if (status === 401 || status === 403) return { ok: false, reason: 'invalid' };

    console.warn(`[slip/auth] token verification unavailable (HTTP ${status}): ${error.message}`);
    return { ok: false, reason: 'unavailable' };
  }

  if (!data.user) return { ok: false, reason: 'invalid' };

  const user: AuthUser = { id: data.user.id, email: data.user.email ?? null };
  verified.set(token, { user, expiresAt: Date.now() + CACHE_TTL_MS });
  return { ok: true, user };
}

/**
 * Attach a user when the request carries a valid token; otherwise carry on.
 *
 * Used on try-on, fit, and body-profile — every route a signed-out visitor
 * must be able to reach.
 */
export const optionalAuth: MiddlewareHandler = async (c, next) => {
  const token = bearerToken(c);
  c.set('accessToken', token);

  if (!token) {
    // The deliberate signed-out path: scan, fit and try-on all work without an
    // account, and the resulting profile is replayed in on first sign-in.
    c.set('user', null);
    await next();
    return;
  }

  const result = await verifyToken(token);

  /**
   * A token that is present but invalid is an error, not anonymity.
   *
   * This used to fall through to `user: null`, which is not a smaller version
   * of being signed in — it changes where the data goes. An anonymous body
   * profile is held in memory and never written to Postgres, so an expired
   * session meant the user saved their measurements, got a 201 and a profile
   * id, and lost the lot on the next restart. Nothing failed anywhere they
   * could see it.
   *
   * Distinguishing "no token" from "bad token" is the whole fix: the first is
   * a supported way to use the product, the second is a session that needs
   * renewing and should say so.
   */
  if (!result.ok) {
    return result.reason === 'invalid'
      ? errorResponse(
          c,
          401,
          'invalid_token',
          'Your session has expired. Sign in again to save this to your account.',
        )
      : errorResponse(
          c,
          503,
          'auth_unavailable',
          "We couldn't check your session just now. Try again in a moment.",
        );
  }

  c.set('user', result.user);
  await next();
};

/**
 * Reject the request unless it carries a valid token.
 *
 * Used on the cart, and nowhere else.
 */
export const requireAuth: MiddlewareHandler = async (c, next) => {
  const token = bearerToken(c);

  if (!token) {
    return errorResponse(
      c,
      401,
      'auth_required',
      'Sign in to save items. You can still try things on without an account.',
    );
  }

  if (!hasSupabaseCredentials) {
    return errorResponse(
      c,
      503,
      'auth_unavailable',
      'Accounts are not configured on this server, so nothing can be saved.',
    );
  }

  const result = await verifyToken(token);
  if (!result.ok) {
    // Same distinction as optionalAuth: a throttled verification is not a
    // reason to tell someone their session ended.
    return result.reason === 'invalid'
      ? errorResponse(c, 401, 'invalid_token', 'Your session has expired. Sign in again.')
      : errorResponse(
          c,
          503,
          'auth_unavailable',
          "We couldn't check your session just now. Try again in a moment.",
        );
  }

  c.set('user', result.user);
  c.set('accessToken', token);
  await next();
};

/** Read the authenticated user inside a `requireAuth` route. */
export function currentUser(c: Context): AuthUser {
  const user = c.get('user');
  if (!user) {
    // Unreachable behind requireAuth; a loud failure beats a silent
    // unscoped query if the middleware is ever removed by accident.
    throw new Error('currentUser() called on a route without requireAuth');
  }
  return user;
}
