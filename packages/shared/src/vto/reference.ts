import { guessGarmentType } from '../extract/sizes.js';
import type { GarmentType, ImageCandidate, Product } from '../types/product.js';
import type { GarmentCategory, TryOnError } from '../types/vto.js';
import { MODEL_WORN_MIN_CONFIDENCE } from '../extract/images.js';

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
 * Pure and shared, so the side panel can grey out the button for exactly the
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
      /** 0–1 that this really shows the garment worn. */
      confidence: number;
      /**
       * Set when the request is allowed but looks likely to fail — an
       * upper-body try-on against an image we suspect is a flat lay. The UI
       * should warn rather than silently promise a result.
       */
      warning?: string;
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

/** The product fields this needs. Keeps callers from having to build a full Product. */
export type GarmentImageSource = Pick<
  Product,
  'imageUrls' | 'modelWornImageUrl' | 'imageCandidates'
>;

/**
 * Pick the reference image for a try-on.
 *
 * Prefers the highest-confidence model-worn candidate. For categories the
 * vendor documents as worn-only, a candidate below
 * `MODEL_WORN_MIN_CONFIDENCE` is refused outright rather than gambled on —
 * a rejected task still costs a credit and several seconds of the user's
 * attention, and the refusal message is more useful than the vendor's.
 */
export function resolveGarmentReference(
  product: GarmentImageSource,
  category: GarmentCategory,
): GarmentReference {
  const candidates: ImageCandidate[] = product.imageCandidates ?? [];
  const best = candidates[0];
  const requiresWorn = REQUIRES_WORN_IMAGE.has(category);

  // Explicit model-worn URL wins — an adapter that set it had better signal
  // than the generic ranker.
  if (product.modelWornImageUrl) {
    return {
      ok: true,
      url: product.modelWornImageUrl,
      kind: 'model_worn',
      confidence: best?.confidence ?? MODEL_WORN_MIN_CONFIDENCE,
    };
  }

  if (requiresWorn) {
    const confidence = best?.confidence ?? 0;
    return {
      ok: false,
      error: {
        code: 'lower_body_requires_worn_image',
        message:
          `Category "${category}" requires a worn-outfit reference image; the best candidate ` +
          `scored ${confidence.toFixed(2)} (${best?.reason ?? 'no images'}), below the ` +
          `${MODEL_WORN_MIN_CONFIDENCE} threshold.`,
        userMessage:
          'This retailer only shows this piece laid flat, and try-on for bottoms needs a photo ' +
          'of it being worn. You can still check the fit estimate — just not the visual.',
        retryable: false,
      },
    };
  }

  const flat = best?.url ?? product.imageUrls[0];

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

  return {
    ok: true,
    url: flat,
    kind: 'flat_product',
    confidence: best?.confidence ?? 0,
    ...(best && best.confidence < MODEL_WORN_MIN_CONFIDENCE
      ? {
          warning:
            'This looks like a flat product photo rather than one on a model, so the try-on may ' +
            'come out poorly.',
        }
      : {}),
  };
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

/**
 * The category to render a saved product under, for layering.
 *
 * `garmentCategoryFor` answers `'auto'` whenever there is no size chart, which
 * is right for a single try-on — YouCam decides, and it decides well. It is
 * wrong for an outfit: a chain has to know which layer a garment is, and
 * `'auto'` is refused rather than guessed at, so a Zara blazer with no
 * published measurements could not be combined with anything. That is the
 * exact case the feature exists for.
 *
 * The title settles it. "COMFORT SUIT BLAZER" is outerwear whether or not the
 * retailer publishes a chart, and a chart-derived type still wins when there
 * is one. `'auto'` now means neither source knew, which is a much smaller set.
 */
export function garmentCategoryForProduct(product: {
  title: string;
  sizeChart?: { garmentType: GarmentType } | null;
}): GarmentCategory {
  if (product.sizeChart) {
    const fromChart = garmentCategoryFor(product.sizeChart.garmentType, true);
    if (fromChart !== 'auto') return fromChart;
  }
  return garmentCategoryFor(guessGarmentType(product.title), true);
}
