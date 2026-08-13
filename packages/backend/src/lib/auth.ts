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
export async function verifyToken(token: string): Promise<AuthUser | null> {
  if (!hasSupabaseCredentials) return null;

  const client = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;

  return { id: data.user.id, email: data.user.email ?? null };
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
  c.set('user', token ? await verifyToken(token) : null);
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

  const user = await verifyToken(token);
  if (!user) {
    return errorResponse(c, 401, 'invalid_token', 'Your session has expired. Sign in again.');
  }

  c.set('user', user);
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
