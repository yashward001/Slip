import { Hono } from 'hono';
import { z } from 'zod';
import type { AddCartItemResponse, CartListResponse, DeleteCartItemResponse } from '@slip/shared';
import { badRequest } from '../lib/errors.js';
import { MOCK_CART_ITEMS, MOCK_PRODUCT } from '../mocks.js';

/**
 * Universal cart.
 *
 * MOCKED. Backed by `cart_items` in Supabase once auth middleware lands — see
 * `db/supabase.ts`. Note that these handlers currently ignore identity
 * entirely; the real ones must scope every query to the authenticated user id
 * from the JWT, never a user id supplied in the request.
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
  availableSizes: z.array(z.string()),
  sizeChart: z.unknown().nullable(),
});

const addItemSchema = z.object({
  product: productSchema,
  selectedSize: z.string().min(1),
  fitEstimate: z.unknown().nullable().optional(),
  tryOnImageUrl: z.string().nullable().optional(),
});

/** GET /cart */
cartRoute.get('/', (c) => {
  // TODO(cart): scope to the authenticated user, read from Supabase.
  const body: CartListResponse = { items: MOCK_CART_ITEMS };
  return c.json(body);
});

/** POST /cart */
cartRoute.post('/', async (c) => {
  const parsed = addItemSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_cart_item', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  // TODO(cart): insert into Supabase and return the persisted row.
  const body: AddCartItemResponse = {
    item: {
      id: 'mock-cart-item-new',
      userId: 'mock-user',
      product: MOCK_PRODUCT,
      selectedSize: parsed.data.selectedSize,
      fitEstimate: null,
      tryOnImageUrl: null,
      addedAt: '2026-01-01T00:00:00.000Z',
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
