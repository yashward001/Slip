import { Hono } from 'hono';
import { z } from 'zod';
import {
  groupCartByRetailer,
  retailerCount,
  type AddCartItemResponse,
  type CartListResponse,
  type DeleteCartItemResponse,
  type UpdateCartItemResponse,
} from '@slip/shared';
import { badRequest, describeValidationFailure, errorResponse, notFound } from '../lib/errors.js';
import { currentUser, requireAuth } from '../lib/auth.js';
import { toTryOnError } from '../services/youcam-errors.js';
import { isConfigured as storageConfigured } from '../services/storage.js';
import {
  addCartItem,
  deleteCartItem,
  listCartItems,
  updateCartItemSize,
  userScopedClient,
} from '../db/cart.js';

/**
 * The universal cart.
 *
 * ## Two rules, and they are the same line
 *
 * **Auth gates saving, not trying on.** Every other route is reachable signed
 * out; this one is not. A visitor can detect a product, scan, and see a full
 * try-on composite before ever seeing a sign-in prompt.
 *
 * **Only a persisted try-on image may be stored.** YouCam's result URLs expire
 * two hours after completion, so saving one would write successfully, look
 * right in a demo, and rot into a broken image later.
 *
 * These are the same boundary: an `'ephemeral'` result is by definition the
 * signed-out path, and a `'persisted'` one needs somewhere to persist *to*.
 * Three mechanisms enforce it, at different distances from the caller:
 *
 *   1. `AddCartItemRequest.tryOnResult` is typed
 *      `Extract<TryOnResult, {kind:'persisted'}>` — a TS caller cannot even
 *      express the mistake.
 *   2. The runtime check below, for callers the compiler cannot reach: a curl,
 *      a stale extension build, another service.
 *   3. A `%makeupar.com%` CHECK constraint in migration 0002, for anything
 *      that bypasses the API entirely.
 */
export const cartRoute = new Hono();

// Every route here requires a session. Nothing else in the API does.
cartRoute.use('*', requireAuth);

const productSchema = z.object({
  id: z.string(),
  retailer: z.string(),
  productUrl: z.string().url(),
  title: z.string(),
  brand: z.string().nullable(),
  price: z.number().nullable(),
  currency: z.string().nullable(),
  imageUrls: z.array(z.string()),
  modelWornImageUrl: z.string().nullable(),
  modelHeightCm: z.number().nullable().optional().default(null),
  imageCandidates: z.array(z.unknown()).default([]),
  colorways: z.array(z.unknown()).default([]),
  selectedColor: z.string().nullable().default(null),
  selectedColorwayKey: z.string().nullable().default(null),
  availableSizes: z.array(z.string()),
  sizeChart: z.unknown().nullable(),
});

/**
 * Only the persisted variant parses. An `'ephemeral'` result fails the literal
 * check and is rejected with an explanation rather than coerced.
 */
const persistedTryOnSchema = z.object({
  kind: z.literal('persisted'),
  url: z.string().url(),
});

const addItemSchema = z.object({
  product: productSchema,
  selectedSize: z.string().min(1),
  fitEstimate: z.unknown().nullable().optional(),
  tryOnResult: persistedTryOnSchema.nullable().optional(),
});

const updateItemSchema = z.object({
  selectedSize: z.string().min(1),
});

/** GET /cart — the cross-retailer view. */
cartRoute.get('/', async (c) => {
  const user = currentUser(c);
  const client = userScopedClient(c.get('accessToken')!);

  try {
    const items = await listCartItems(client, user.id);

    const body: CartListResponse = {
      items,
      // Grouped server-side so every client renders the cross-retailer span
      // identically — it is the idea most easily missed from a flat list.
      groups: groupCartByRetailer(items),
      retailerCount: retailerCount(items),
    };

    return c.json(body);
  } catch (e) {
    return errorResponse(c, 500, 'cart_read_failed', (e as Error).message);
  }
});

/** POST /cart */
cartRoute.post('/', async (c) => {
  const user = currentUser(c);
  const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;

  // Distinguish "you sent an expiring URL" from generic schema noise — the
  // caller needs to know this is a durability rule, not a typo.
  const attempted = raw?.['tryOnResult'] as { kind?: string } | null | undefined;
  if (attempted && attempted.kind === 'ephemeral') {
    const error = toTryOnError(
      'storage_required_for_cart',
      'Refusing to persist an ephemeral YouCam URL: it expires 2 hours after the task completed.',
    );
    return c.json({ error: { code: error.code, message: error.userMessage } }, 422);
  }

  const parsed = addItemSchema.safeParse(raw);
  if (!parsed.success) {
    return badRequest(c, 'invalid_cart_item', describeValidationFailure(parsed.error));
  }

  // Saving an image we cannot host is exactly the corruption this guards.
  if (parsed.data.tryOnResult && !storageConfigured()) {
    const error = toTryOnError('storage_required_for_cart');
    return errorResponse(c, 503, error.code, error.userMessage);
  }

  try {
    const item = await addCartItem(userScopedClient(c.get('accessToken')!), {
      userId: user.id,
      product: parsed.data.product as never,
      selectedSize: parsed.data.selectedSize,
      fitEstimate: (parsed.data.fitEstimate ?? null) as never,
      tryOnImageUrl: parsed.data.tryOnResult?.url ?? null,
    });

    const body: AddCartItemResponse = { item };
    return c.json(body, 201);
  } catch (e) {
    return errorResponse(c, 500, 'cart_write_failed', (e as Error).message);
  }
});

/** PATCH /cart/:id — change the selected size. */
cartRoute.patch('/:id', async (c) => {
  const user = currentUser(c);
  const id = c.req.param('id');

  const parsed = updateItemSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_cart_update', describeValidationFailure(parsed.error));
  }

  try {
    const item = await updateCartItemSize(
      userScopedClient(c.get('accessToken')!),
      user.id,
      id,
      parsed.data.selectedSize,
    );

    // Another user's row is indistinguishable from a missing one, deliberately:
    // a 403 would confirm the id exists.
    if (!item) return notFound(c, 'cart_item_not_found', `No cart item ${id}`);

    const body: UpdateCartItemResponse = { item };
    return c.json(body);
  } catch (e) {
    return errorResponse(c, 500, 'cart_write_failed', (e as Error).message);
  }
});

/** DELETE /cart/:id */
cartRoute.delete('/:id', async (c) => {
  const user = currentUser(c);
  const id = c.req.param('id');

  try {
    const deleted = await deleteCartItem(userScopedClient(c.get('accessToken')!), user.id, id);
    if (!deleted) return notFound(c, 'cart_item_not_found', `No cart item ${id}`);

    const body: DeleteCartItemResponse = { deleted: true, id };
    return c.json(body);
  } catch (e) {
    return errorResponse(c, 500, 'cart_write_failed', (e as Error).message);
  }
});
