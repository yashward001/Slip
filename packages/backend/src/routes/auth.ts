import { Hono } from 'hono';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { badRequest, describeValidationFailure, errorResponse } from '../lib/errors.js';
import { env, hasSupabaseCredentials } from '../env.js';

/**
 * Email and password sign-up for the onboarding page.
 *
 * ## Why this is server-side
 *
 * The onboarding page could call Supabase directly, but going through here
 * keeps the page a plain static bundle with no auth SDK in it, and gives one
 * place to decide what "signed up" means.
 *
 * ## Why the account is confirmed immediately
 *
 * `email_confirm: true` skips the confirmation email. A confirmation link in
 * the middle of onboarding would strand the user between creating an account
 * and entering measurements — they would have to leave, find an email, come
 * back, and resume a form that no longer has their answers. The trade is
 * deliberate and worth naming: we are not verifying that the address belongs
 * to them. Nothing in this product emails users or treats the address as
 * proof of anything; it is a login handle.
 */
export const authRoute = new Hono();

const signUpSchema = z.object({
  email: z.string().email(),
  // Supabase's own floor is 6. Longer is better, but rejecting a password the
  // provider would accept only teaches people to add "1!" to the end.
  password: z.string().min(8, 'Use at least 8 characters.'),
});

/** Service-role client. Never constructed at module scope — see env.ts. */
function adminClient() {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

function anonClient() {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
}

/**
 * POST /auth/sign-up
 *
 * Returns a session, not just a user. The next thing the page does is write a
 * body profile, which needs a token — handing back a user id and making the
 * page sign in separately would be two round trips and one more failure point
 * in the middle of onboarding.
 */
authRoute.post('/sign-up', async (c) => {
  if (!hasSupabaseCredentials) {
    return errorResponse(
      c,
      503,
      'auth_unconfigured',
      'Accounts are not configured on this server.',
    );
  }

  const parsed = signUpSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_credentials', describeValidationFailure(parsed.error));
  }

  const { email, password } = parsed.data;

  try {
    const { error: createError } = await adminClient().auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (createError) {
      /**
       * An existing address is the single most likely failure here, and it has
       * a specific remedy — sign in — that a generic 500 would hide. Supabase
       * phrases this several ways across versions, hence matching loosely.
       */
      if (/already|exists|registered/i.test(createError.message)) {
        return errorResponse(
          c,
          409,
          'email_taken',
          'That email already has an account. Sign in from the extension instead.',
        );
      }
      throw new Error(createError.message);
    }

    const { data, error: signInError } = await anonClient().auth.signInWithPassword({
      email,
      password,
    });

    if (signInError || !data.session) {
      throw new Error(signInError?.message ?? 'Signed up but could not start a session.');
    }

    return c.json(
      {
        accessToken: data.session.access_token,
        userId: data.user.id,
        email: data.user.email ?? email,
      },
      201,
    );
  } catch (e) {
    return errorResponse(c, 500, 'sign_up_failed', (e as Error).message);
  }
});

/**
 * POST /auth/sign-in
 *
 * The onboarding page needs this for the "already have an account" case, so
 * someone who abandoned onboarding halfway can come back and finish rather
 * than being told their email is taken and left there.
 */
authRoute.post('/sign-in', async (c) => {
  if (!hasSupabaseCredentials) {
    return errorResponse(
      c,
      503,
      'auth_unconfigured',
      'Accounts are not configured on this server.',
    );
  }

  const parsed = signUpSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_credentials', describeValidationFailure(parsed.error));
  }

  const { data, error } = await anonClient().auth.signInWithPassword(parsed.data);

  if (error || !data.session) {
    // Deliberately not distinguishing "no such account" from "wrong password".
    return errorResponse(c, 401, 'invalid_credentials', 'That email and password did not match.');
  }

  return c.json({
    accessToken: data.session.access_token,
    userId: data.user.id,
    email: data.user.email ?? parsed.data.email,
  });
});
