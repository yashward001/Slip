import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * RLS enforcement — cross-user isolation.
 *
 * ## Why this cannot be a unit test
 *
 * An RLS policy that is written but never applied looks completely correct
 * everywhere you would normally look. The migration reads fine. The dashboard
 * shows the rows, because the service role bypasses RLS. The only way to know
 * whether the boundary actually holds is to authenticate as one user and try
 * to read another's rows through the anon key, which needs a real database.
 *
 * ## When this runs
 *
 * Only with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
 * `SUPABASE_ANON_KEY` set. Otherwise every case is skipped — loudly, so a
 * green suite is never mistaken for a verified boundary.
 *
 * There is also `supabase/verify_rls.sql`, which checks the same properties
 * directly in Postgres if you would rather not run Node against production.
 */

const url = process.env['SUPABASE_URL'];
const serviceKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];
const anonKey = process.env['SUPABASE_ANON_KEY'];

const configured = Boolean(url && serviceKey && anonKey);

if (!configured) {
  console.warn(
    '\x1b[33m[rls] SKIPPED — set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and ' +
      'SUPABASE_ANON_KEY to actually verify cross-user isolation. ' +
      'These policies are UNVERIFIED until this runs.\x1b[0m',
  );
}

const password = 'slip-rls-test-password-1!';
const emailA = `rls-a-${Date.now()}@slip.test`;
const emailB = `rls-b-${Date.now()}@slip.test`;

interface TestUser {
  id: string;
  client: SupabaseClient;
}

let admin: SupabaseClient;
let userA: TestUser;
let userB: TestUser;
let itemAId: string;

async function createUser(email: string): Promise<TestUser> {
  let { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  /**
   * One retry on a network failure.
   *
   * Reaching Supabase from here fails intermittently, and a suite that reports
   * broken row-level security because a socket dropped is a suite people learn
   * to ignore. Only transport errors are retried — anything Supabase actually
   * refused is reported as-is.
   */
  if (error && /fetch failed|ECONNRESET|ETIMEDOUT/i.test(error.message)) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    ({ data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  }

  if (error || !data.user) {
    // `fetch failed` here is the network, not RLS. Saying so saves the next
    // person reading this from auditing policies that are fine.
    const network = /fetch failed|ECONNRESET|ETIMEDOUT/i.test(error?.message ?? '');
    throw new Error(
      `Could not create ${email}: ${error?.message}` +
        (network ? ' — this is a network failure reaching Supabase, not an RLS problem.' : ''),
    );
  }

  const client = createClient(url!, anonKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) {
    /**
     * Name the likely cause. Supabase rate-limits its auth endpoint, and this
     * suite signs in two fresh users per run — so running the suites back to
     * back throttles it, and the failure that surfaces looks like broken RLS
     * rather than a temporary refusal to sign anyone in.
     */
    const throttled = signInError.status === 429 || /rate limit/i.test(signInError.message);
    throw new Error(
      `Could not sign in ${email}: ${signInError.message}` +
        (throttled
          ? ' — this is Supabase auth rate limiting, not an RLS failure. Wait a minute and rerun.'
          : ''),
    );
  }

  return { id: data.user.id, client };
}

describe.skipIf(!configured)('RLS — a user can only reach their own rows', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    userA = await createUser(emailA);
    userB = await createUser(emailB);

    // Each user saves one item, through their own session.
    const insert = async (user: TestUser, retailer: string) => {
      const { data, error } = await user.client
        .from('cart_items')
        .insert({
          user_id: user.id,
          retailer,
          product_url: `https://${retailer}.example/${user.id}`,
          product: { title: `${retailer} item`, retailer },
          selected_size: 'M',
        })
        .select()
        .single();
      if (error) throw new Error(`Insert failed for ${retailer}: ${error.message}`);
      return data.id as string;
    };

    itemAId = await insert(userA, 'zara');
    await insert(userB, 'hm');
  }, 60_000);

  afterAll(async () => {
    if (!configured) return;
    for (const user of [userA, userB]) {
      if (user?.id) await admin.auth.admin.deleteUser(user.id).catch(() => undefined);
    }
  }, 60_000);

  it("A sees only A's cart", async () => {
    const { data, error } = await userA.client.from('cart_items').select('*');
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0]!.user_id).toBe(userA.id);
  });

  it("B sees only B's cart", async () => {
    const { data, error } = await userB.client.from('cart_items').select('*');
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0]!.user_id).toBe(userB.id);
  });

  it("B cannot read A's row even when asking for it by id", async () => {
    // The headline case. An explicit id is the strongest possible probe.
    const { data } = await userB.client.from('cart_items').select('*').eq('id', itemAId);
    expect(data).toEqual([]);
  });

  it("B cannot update A's row", async () => {
    const { data } = await userB.client
      .from('cart_items')
      .update({ selected_size: 'XXL' })
      .eq('id', itemAId)
      .select();
    expect(data ?? []).toEqual([]);

    // And A's row is untouched.
    const { data: after } = await userA.client
      .from('cart_items')
      .select('selected_size')
      .eq('id', itemAId)
      .single();
    expect(after!.selected_size).toBe('M');
  });

  it("B cannot delete A's row", async () => {
    const { data } = await userB.client.from('cart_items').delete().eq('id', itemAId).select();
    expect(data ?? []).toEqual([]);

    const { data: still } = await userA.client.from('cart_items').select('id').eq('id', itemAId);
    expect(still).toHaveLength(1);
  });

  it('B cannot insert a row owned by A', async () => {
    const { error } = await userB.client.from('cart_items').insert({
      user_id: userA.id,
      retailer: 'zara',
      product_url: 'https://forged.example',
      product: {},
      selected_size: 'S',
    });
    // WITH CHECK rejects it outright rather than silently writing.
    expect(error).not.toBeNull();
  });

  it('body profiles are isolated too — these hold pose landmarks', async () => {
    await userA.client.from('body_profiles').insert({
      user_id: userA.id,
      height_cm: 175,
      pose_landmarks: [],
      pose_world_landmarks: [],
    });

    const { data } = await userB.client.from('body_profiles').select('*');
    expect(data ?? []).toEqual([]);
  });

  it('a cart item still points at our storage, not a YouCam URL', async () => {
    // The 2-hour expiry trap. The CHECK constraint from migration 0002 is the
    // last line of defence, below the type and the runtime check.
    const { error } = await userA.client.from('cart_items').insert({
      user_id: userA.id,
      retailer: 'zara',
      product_url: 'https://www.zara.com/expiring',
      product: {},
      selected_size: 'M',
      try_on_image_url: 'https://yce-us.s3-accelerate.amazonaws.com/ttl30/x.jpg?X-Amz-Signature=1',
    });

    expect(error).not.toBeNull();
    expect(error?.message ?? '').toMatch(/try_on_image_url|constraint/i);
  });
});
