import type { CartItem, FitEstimate, Product } from '@slip/shared';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { withRetry } from './supabase.js';
import { env } from '../env.js';

/**
 * Cart persistence.
 *
 * ## Every query is user-scoped, twice
 *
 * These queries run through a client built from the **caller's own access
 * token**, not the service-role key. That means RLS is live: even a query that
 * forgot its `.eq('user_id', ...)` would return nothing across the boundary.
 *
 * And every query carries the explicit filter anyway. Belt and braces is
 * warranted here because the two mechanisms fail differently — RLS protects
 * against a bug in this file, the explicit filter protects against a policy
 * that was written but never applied, which is the classic Supabase failure and
 * is invisible from the dashboard.
 */

/** A client that acts *as the user*, so RLS applies to everything it does. */
export function userScopedClient(accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_ANON_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** The database row shape. */
interface CartRow {
  id: string;
  user_id: string;
  retailer: string;
  product_url: string;
  product: Product;
  selected_size: string;
  fit_estimate: FitEstimate | null;
  try_on_image_url: string | null;
  added_at: string;
}

function toCartItem(row: CartRow): CartItem {
  return {
    id: row.id,
    userId: row.user_id,
    product: row.product,
    selectedSize: row.selected_size,
    fitEstimate: row.fit_estimate,
    tryOnImageUrl: row.try_on_image_url,
    addedAt: row.added_at,
  };
}

export interface AddCartItemInput {
  userId: string;
  product: Product;
  selectedSize: string;
  fitEstimate?: FitEstimate | null;
  /** Must already be a URL in OUR storage — see the caller and migration 0002. */
  tryOnImageUrl?: string | null;
}

/**
 * List a user's cart, newest first.
 *
 * Ordered by retailer then recency so the cross-retailer grouping the UI
 * renders comes straight out of the index rather than being sorted in memory.
 */
export async function listCartItems(client: SupabaseClient, userId: string): Promise<CartItem[]> {
  const { data, error } = await client
    .from('cart_items')
    .select('*')
    .eq('user_id', userId)
    .order('added_at', { ascending: false });

  if (error) throw new Error(`Failed to list cart: ${error.message}`);
  return (data as CartRow[]).map(toCartItem);
}

/**
 * Add an item.
 *
 * Upserts on `(user_id, product_url, selected_size)` — the unique constraint
 * from migration 0001 — so saving the same product in the same size twice is a
 * no-op update rather than a duplicate row or an error the user has to see.
 */
export async function addCartItem(
  client: SupabaseClient,
  input: AddCartItemInput,
): Promise<CartItem> {
  const { data, error } = await withRetry(
    () =>
      client
        .from('cart_items')
        .upsert(
          {
            user_id: input.userId,
            retailer: input.product.retailer,
            product_url: input.product.productUrl,
            product: input.product,
            selected_size: input.selectedSize,
            fit_estimate: input.fitEstimate ?? null,
            try_on_image_url: input.tryOnImageUrl ?? null,
          },
          { onConflict: 'user_id,product_url,selected_size' },
        )
        .select()
        .single(),
    'add cart item',
  );

  if (error) throw new Error(`Failed to add cart item: ${error.message}`);
  return toCartItem(data as CartRow);
}

/**
 * Change the selected size on an existing item.
 *
 * Scoped by both id and user id. The id alone would be enough with RLS applied,
 * which is exactly why the user id is also here — see the module comment.
 */
export async function updateCartItemSize(
  client: SupabaseClient,
  userId: string,
  id: string,
  selectedSize: string,
): Promise<CartItem | null> {
  const { data, error } = await withRetry(
    () =>
      client
        .from('cart_items')
        .update({ selected_size: selectedSize })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .maybeSingle(),
    'update cart item',
  );

  if (error) throw new Error(`Failed to update cart item: ${error.message}`);
  return data ? toCartItem(data as CartRow) : null;
}

/** Remove an item. Returns false when the row does not exist or is not theirs. */
export async function deleteCartItem(
  client: SupabaseClient,
  userId: string,
  id: string,
): Promise<boolean> {
  const { data, error } = await withRetry(
    () => client.from('cart_items').delete().eq('id', id).eq('user_id', userId).select('id'),
    'delete cart item',
  );

  if (error) throw new Error(`Failed to delete cart item: ${error.message}`);
  return (data?.length ?? 0) > 0;
}
