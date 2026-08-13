import type { GarmentType, Product } from '../types/product.js';
import type { GarmentCategory, TryOnError } from '../types/vto.js';

/**
 * Choosing which garment image to send as the VTO reference.
 *
 * This exists because of a hard constraint in the vendor spec:
 *
 * > Lower-body: "Only actual worn outfits are supported, not standalone
 * > product images."
 *
 * Zara, H&M, and Shein overwhelmingly serve flat product shots for bottoms.
 * So lower-body try-on is expected to be unavailable on much of our own target
 * inventory. The honest response is to detect it before spending a credit and
 * say so plainly, rather than let the API fail opaquely a few seconds later.
 *
 * Pure and shared so the side panel can grey out the button for the same
 * reason the backend would reject the request.
 */

/** A resolved reference image, or the reason there isn't a usable one. */
export type GarmentReference =
  | {
      ok: true;
      /** The URL to send as `ref_file_url`. */
      url: string;
      /** Which image we picked, for diagnostics. */
      kind: 'model_worn' | 'flat_product';
    }
  | { ok: false; error: TryOnError };

/**
 * Categories where the vendor requires a worn outfit rather than a flat shot.
 *
 * `full_body` is included on the same reasoning: it necessarily covers the
 * lower body, so a flat shot of trousers cannot satisfy it either.
 */
const REQUIRES_WORN_IMAGE: ReadonlySet<GarmentCategory> = new Set<GarmentCategory>([
  'lower_body',
  'full_body',
]);

/**
 * Pick the reference image for a try-on.
 *
 * A model-worn image is always preferred when present — it satisfies every
 * category and generally produces a better result even for upper body. The
 * flat product shot is the fallback, and is refused outright for categories
 * the vendor documents as worn-only.
 */
export function resolveGarmentReference(
  product: Pick<Product, 'imageUrls' | 'modelWornImageUrl'>,
  category: GarmentCategory,
): GarmentReference {
  if (product.modelWornImageUrl) {
    return { ok: true, url: product.modelWornImageUrl, kind: 'model_worn' };
  }

  const flat = product.imageUrls[0];

  if (REQUIRES_WORN_IMAGE.has(category)) {
    return {
      ok: false,
      error: {
        code: 'lower_body_requires_worn_image',
        message: `Category "${category}" requires a worn-outfit reference image; this page offers only a flat product shot.`,
        userMessage:
          'This retailer only shows this piece laid flat, and try-on for bottoms needs a photo of it being worn. You can still check the fit estimate — just not the visual.',
        retryable: false,
      },
    };
  }

  if (!flat) {
    return {
      ok: false,
      error: {
        code: 'error_invalid_ref',
        message: 'Product has no usable image URL.',
        userMessage: "We couldn't find a usable photo of this item on the page.",
        retryable: false,
      },
    };
  }

  return { ok: true, url: flat, kind: 'flat_product' };
}

/**
 * Map a scraped garment type onto a VTO category.
 *
 * Defaults to `auto` unless the adapter is confident, because a wrong explicit
 * category produces `error_apply_region_mismatch` *after* the credit is spent,
 * whereas `auto` lets the vendor decide.
 */
export function garmentCategoryFor(garmentType: GarmentType, confident: boolean): GarmentCategory {
  if (!confident) return 'auto';

  switch (garmentType) {
    case 'top':
      return 'upper_body';
    case 'bottom':
      return 'lower_body';
    case 'dress':
      return 'full_body';
    case 'outerwear':
      return 'outerwear';
    default:
      return 'auto';
  }
}
