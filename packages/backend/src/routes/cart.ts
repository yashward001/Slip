import { Hono } from 'hono';
import { z } from 'zod';
import type { AddCartItemResponse, CartListResponse, DeleteCartItemResponse } from '@slip/shared';
import { badRequest, errorResponse } from '../lib/errors.js';
import { toTryOnError } from '../services/youcam-errors.js';
import { isConfigured as storageConfigured } from '../services/storage.js';
import { MOCK_CART_ITEMS, MOCK_PRODUCT } from '../mocks.js';

/**
 * Universal cart.
 *
 * ## The persisted-only rule
 *
 * A cart item may only ever hold a try-on image we host ourselves. YouCam's
 * result URLs expire two hours after completion, so saving one would write
 * successfully, look right during a demo, and silently rot into a broken
 * image — the failure surfaces long after the code that caused it.
 *
 * `AddCartItemRequest.tryOnResult` is typed as `Extract<TryOnResult,
 * { kind: 'persisted' }>`, so a TypeScript caller cannot pass an ephemeral
 * result at all. The runtime check below covers the untyped callers the
 * compiler cannot reach — a curl, a stale extension build, another service.
 *
 * When storage is unconfigured this endpoint fails loudly rather than saving
 * something that will break. That is the deliberate asymmetry with the preview
 * path, which degrades to an ephemeral URL and keeps working.
 */
export const cartRoute = new Hono();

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
  imageCandidates: z.array(z.unknown()).default([]),
  colorways: z.array(z.unknown()).default([]),
  selectedColor: z.string().nullable().default(null),
  availableSizes: z.array(z.string()),
  sizeChart: z.unknown().nullable(),
});

/**
 * Only the persisted variant is accepted. An `'ephemeral'` result fails the
 * literal check and is rejected with an explanation, not coerced.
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

/** GET /cart */
cartRoute.get('/', (c) => {
  // TODO(cart): scope to the authenticated user, read from Supabase.
  const body: CartListResponse = { items: MOCK_CART_ITEMS };
  return c.json(body);
});

/** POST /cart */
cartRoute.post('/', async (c) => {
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
    return badRequest(c, 'invalid_cart_item', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  // Saving an image we cannot host is exactly the corruption this guards.
  if (parsed.data.tryOnResult && !storageConfigured()) {
    const error = toTryOnError('storage_required_for_cart');
    return errorResponse(c, 503, error.code, error.userMessage);
  }

  // TODO(cart): insert into Supabase and return the persisted row.
  const body: AddCartItemResponse = {
    item: {
      id: 'mock-cart-item-new',
      userId: 'local-user',
      product: MOCK_PRODUCT,
      selectedSize: parsed.data.selectedSize,
      fitEstimate: null,
      tryOnImageUrl: parsed.data.tryOnResult?.url ?? null,
      addedAt: new Date().toISOString(),
    },
  };

  return c.json(body, 201);
});

/** DELETE /cart/:id */
cartRoute.delete('/:id', (c) => {
  const id = c.req.param('id');

  // TODO(cart): delete from Supabase, scoped to the authenticated user.
  const body: DeleteCartItemResponse = { deleted: true, id };
  return c.json(body);
});
