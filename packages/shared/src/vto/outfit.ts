import type { GarmentCategory } from '../types/vto.js';

/**
 * Planning a multi-garment try-on.
 *
 * YouCam renders one garment per task, so an outfit is a *chain*: the person
 * photo takes the first garment, that result becomes the subject for the
 * second, and so on. Each link costs a credit and a round trip, which is why
 * the plan is validated before any of it is spent.
 *
 * Two things have to be decided up front, and neither is the user's job:
 *
 *   1. **Order.** Chaining is layering. A blazer rendered before the shirt
 *      beneath it produces a blazer with a shirt painted over the top of it.
 *      Selection order is not layering order and cannot be trusted as one.
 *   2. **Compatibility.** Two shirts do not layer, they replace — the second
 *      pass would simply overwrite the first, at the cost of a credit and with
 *      nothing to show for it.
 */

/**
 * Layering order, outward from the body.
 *
 * Shoes sit last because they touch nothing else; putting them anywhere in the
 * middle would let a later upper-body pass repaint them.
 */
const LAYER_ORDER: Record<GarmentCategory, number> = {
  lower_body: 0,
  upper_body: 1,
  outerwear: 2,
  shoes: 3,
  // Neither is a layer. Both are rejected below, and their order never applies.
  full_body: 99,
  auto: 99,
};

/** Categories that stack. Anything outside this cannot be combined. */
const LAYERABLE: ReadonlySet<GarmentCategory> = new Set<GarmentCategory>([
  'lower_body',
  'upper_body',
  'outerwear',
  'shoes',
]);

/** Human names, for messages the user reads. */
const CATEGORY_LABEL: Record<GarmentCategory, string> = {
  lower_body: 'bottoms',
  upper_body: 'tops',
  outerwear: 'outerwear',
  shoes: 'shoes',
  full_body: 'full outfits',
  auto: 'uncategorised items',
};

export interface OutfitItem {
  /** Cart item id, so the caller can map a result back to what was selected. */
  id: string;
  garmentCategory: GarmentCategory;
  garmentImageUrl: string;
  /** The page it came from. Used as a Referer when fetching the image. */
  productUrl?: string;
  /** Siblings to fall back to when the chosen image cannot be fetched. */
  alternateImageUrls?: string[];
  /** For display in progress and errors. */
  label?: string;
}

export type OutfitPlan =
  | { ok: true; ordered: OutfitItem[] }
  | { ok: false; reason: string };

/** How many garments may be chained in one outfit. */
export const MAX_OUTFIT_ITEMS = 4;

/**
 * Order a selection into a chain, or explain why it cannot be one.
 *
 * Pure and separate from the request so the rules can be tested without
 * spending credits on them — which is the whole point of validating first.
 */
export function planOutfit(items: OutfitItem[]): OutfitPlan {
  if (items.length === 0) return { ok: false, reason: 'Pick at least one item to try on.' };

  if (items.length === 1) return { ok: true, ordered: [...items] };

  if (items.length > MAX_OUTFIT_ITEMS) {
    return {
      ok: false,
      reason: `Up to ${MAX_OUTFIT_ITEMS} items at once — each one is a separate render.`,
    };
  }

  /**
   * `full_body` is already a complete outfit and `auto` means we never
   * established what the garment is. Chaining either would produce a
   * confidently wrong image rather than a failure.
   */
  const unlayerable = items.find((item) => !LAYERABLE.has(item.garmentCategory));
  if (unlayerable) {
    return {
      ok: false,
      reason: `${CATEGORY_LABEL[unlayerable.garmentCategory]} can't be combined with other items. Try it on its own.`,
    };
  }

  const seen = new Map<GarmentCategory, OutfitItem>();
  for (const item of items) {
    const clash = seen.get(item.garmentCategory);
    if (clash) {
      return {
        ok: false,
        reason: `Two ${CATEGORY_LABEL[item.garmentCategory]} can't be worn at once — the second would just replace the first. Pick one.`,
      };
    }
    seen.set(item.garmentCategory, item);
  }

  // Stable within a category, though duplicates are already rejected above.
  const ordered = [...items].sort(
    (a, b) => LAYER_ORDER[a.garmentCategory] - LAYER_ORDER[b.garmentCategory],
  );

  return { ok: true, ordered };
}
