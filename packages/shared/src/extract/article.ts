import type { JsonLdVariant } from './jsonld.js';
import { offersOf } from './jsonld.js';

/**
 * Deriving the article id — the key colourways are actually grouped by.
 *
 * ## Why colour name is not safe
 *
 * H&M ships two distinct articles under a single colour name. On the
 * Wide-Leg Jeans page, `1348295002` and `1348295003` are *both* labelled
 * "Dark denim blue": same name, same price, same description, but different
 * images and different product URLs. Two washes the retailer labels identically.
 *
 * Grouping by colour name merges them into one colourway holding 24 variants
 * across 12 sizes — every size duplicated, and an arbitrary winner for the
 * garment image. That image is what we send to the VTO API as `ref_file_url`,
 * so the user would try on a garment they were not looking at, with no error
 * anywhere. Silent and wrong, which is the worst combination.
 *
 * ## The key
 *
 * A composite of article id and colour name:
 *
 *   - Article id alone would merge distinct colours on retailers that serve
 *     every colourway from one URL.
 *   - Colour alone is the bug above.
 *
 * Together they split correctly in both directions.
 */

/**
 * Extract a retailer article id from a variant.
 *
 * Two sources, most reliable first:
 *
 *   1. `offers.url` — H&M's `productpage.1348295003.html`. This is the
 *      strongest signal because a distinct URL *is* a distinct product.
 *   2. The SKU prefix. H&M SKUs are `{articleId}{sizeCode}` with no separator
 *      (`1348295003029`); Zara's are `{productId}-{colorId}-{sizeId}`. Both
 *      yield the article-level id as the leading digits.
 */
export function articleIdOf(variant: JsonLdVariant): string | null {
  for (const offer of offersOf(variant)) {
    const url = typeof offer.url === 'string' ? offer.url : null;
    if (!url) continue;

    const fromUrl = articleIdFromUrl(url);
    if (fromUrl) return fromUrl;
  }

  return articleIdFromSku(variant.sku);
}

/**
 * Read an article id out of a product URL.
 *
 * `productpage.1348295003.html` is H&M's shape. The generic fallback takes the
 * longest run of digits in the path, which covers retailers that put a numeric
 * id in the slug and safely yields null when there isn't one.
 */
export function articleIdFromUrl(url: string): string | null {
  const hm = /productpage\.(\d{6,})\.html/.exec(url);
  if (hm?.[1]) return hm[1];

  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url;
  }

  const runs = path.match(/\d{6,}/g);
  if (!runs || runs.length === 0) return null;

  return runs.reduce((longest, run) => (run.length > longest.length ? run : longest));
}

/**
 * Read an article id from a SKU.
 *
 * Zara separates with hyphens; H&M concatenates. For the concatenated form we
 * take the leading digits minus a trailing size code — H&M's size codes are
 * three digits, so a 13-digit SKU yields a 10-digit article.
 */
export function articleIdFromSku(sku: string | undefined): string | null {
  if (!sku) return null;

  if (sku.includes('-')) {
    const prefix = sku.split('-')[0];
    return prefix && /^\d{6,}$/.test(prefix) ? prefix : null;
  }

  if (/^\d{13}$/.test(sku)) return sku.slice(0, 10);
  if (/^\d{6,}$/.test(sku)) return sku;

  return null;
}

/** The colour id, where the SKU exposes one separately. */
export function colorIdOf(variant: JsonLdVariant): string | null {
  const sku = variant.sku;
  if (!sku) return null;

  // Zara: {productId}-{colorId}-{sizeId}
  if (sku.includes('-')) return sku.split('-')[1] ?? null;

  return null;
}

/**
 * The composite grouping key. See the module comment for why both parts are
 * needed.
 */
export function colorwayKeyOf(variant: JsonLdVariant): string {
  const article = articleIdOf(variant) ?? '';
  const color = variant.color?.trim() ?? '';
  return `${article}::${color}`;
}
