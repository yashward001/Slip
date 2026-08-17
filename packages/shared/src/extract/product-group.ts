import type { Colorway, Product } from '../types/product.js';
import {
  type JsonLdProductGroup,
  type JsonLdVariant,
  brandOf,
  findProductGroup,
  imagesOf,
  isAvailable,
  offersOf,
  parseJsonLdBlocks,
  priceOf,
} from './jsonld.js';
import { bestModelWornImage, rankImages } from './images.js';
import { articleIdOf, colorIdOf, colorwayKeyOf } from './article.js';
import { guessGarmentType, sizeChartFromNumericSizes } from './sizes.js';
import { extractModelHeightCm } from './model-height.js';

/**
 * Turn a schema.org ProductGroup into Slip's `Product`.
 *
 * The central decision here is **grouping by colour, not by variant**.
 * `hasVariant` is the cross product of colour and size — 48 entries for 3
 * colours × 12 sizes on the H&M jeans page — but images attach to the colour.
 * Flattening all 48 into one image list would mix three colourways together
 * and hand the VTO API a garment the user is not looking at.
 */

export interface ExtractOptions {
  /** Canonical URL of the page. */
  productUrl: string;
  /** Adapter slug, or 'generic' when no retailer adapter matched. */
  retailer?: string;
  /**
   * Colour to select. Falls back to the first colourway. In the extension this
   * comes from the page's own selection state where an adapter can read it.
   */
  preferredColor?: string | null;
}

/** Strip tracking and variant query params so the same page yields one id. */
function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Stable id from a URL, for retailers that publish no group id. */
function idFromUrl(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash << 5) - hash + url.charCodeAt(i);
    hash |= 0;
  }
  return `url-${Math.abs(hash).toString(36)}`;
}

/**
 * Group variants into colourways, preserving the retailer's ordering.
 *
 * Keyed on article id **and** colour, never colour alone — H&M ships two
 * different articles under one colour name, and merging them would hand the
 * VTO API an arbitrary garment image. See `article.ts`.
 */
export function groupByColor(variants: JsonLdVariant[]): Colorway[] {
  const groups = new Map<string, JsonLdVariant[]>();

  for (const variant of variants) {
    const key = colorwayKeyOf(variant);
    const existing = groups.get(key);
    if (existing) existing.push(variant);
    else groups.set(key, [variant]);
  }

  const colorways: Colorway[] = [];

  for (const [key, group] of groups) {
    // A product with no colour axis still has exactly one colourway.
    const color = group[0]?.color?.trim() || 'Default';
    // Images are per-colour, so the union across this colour's variants is the
    // colourway's gallery. Deduped because every size repeats the same images.
    const imageUrls = [...new Set(group.flatMap(imagesOf))];

    // Only in-stock sizes. Offering a size the user cannot buy wastes a
    // try-on and produces a fit verdict for a garment they can't have.
    const availableSizes = [
      ...new Set(
        group
          .filter(isAvailable)
          .map((variant) => variant.size?.trim())
          .filter((size): size is string => Boolean(size)),
      ),
    ];

    const priced = group.map(priceOf).find((p) => p.price !== null) ?? {
      price: null,
      currency: null,
    };

    const imageCandidates = rankImages(imageUrls);

    const first = group[0];

    colorways.push({
      key,
      articleId: first ? articleIdOf(first) : null,
      color,
      colorId: first ? colorIdOf(first) : null,
      productUrl: (first && offersOf(first).find((o) => typeof o.url === 'string')?.url) ?? null,
      imageUrls,
      imageCandidates,
      availableSizes,
      price: priced.price,
      currency: priced.currency,
    });
  }

  return colorways;
}

/**
 * Build a `Product` from a parsed ProductGroup.
 *
 * Returns null when the group yields nothing usable — no colourway with both
 * an image and a size — rather than a half-filled Product that would fail
 * later and further from the cause.
 */
export function productFromProductGroup(
  group: JsonLdProductGroup,
  options: ExtractOptions,
): Product | null {
  const variants = group.hasVariant ?? [];
  if (variants.length === 0) return null;

  const colorways = groupByColor(variants);
  const usable = colorways.filter((c) => c.availableSizes.length > 0);
  if (usable.length === 0) return null;

  const selected =
    (options.preferredColor && usable.find((c) => c.color === options.preferredColor)) ||
    usable[0]!;

  const title = group.name?.trim() ?? '';
  const url = canonicalUrl(options.productUrl);

  /**
   * Numeric sizing (`32/32`) states body measurements directly, so it beats any
   * chart we would otherwise have to scrape. Adapters may still attach a real
   * chart afterwards; see the tier-2 note in the adapter interface.
   *
   * The garment type gates it rather than merely labelling it: a bare number
   * means waist-in-inches on trousers and something else entirely on a jacket.
   */
  const sizeChart = sizeChartFromNumericSizes(selected.availableSizes, guessGarmentType(title));

  const modelWorn = bestModelWornImage(selected.imageCandidates);

  return {
    id: group.productGroupID?.trim() || idFromUrl(url),
    retailer: options.retailer ?? 'generic',
    productUrl: url,
    title,
    brand: brandOf(group),
    price: selected.price,
    currency: selected.currency,

    colorways: usable,
    selectedColor: selected.color,
    selectedColorwayKey: selected.key,

    imageUrls: selected.imageUrls,
    modelWornImageUrl: modelWorn?.url ?? null,
    imageCandidates: selected.imageCandidates,

    availableSizes: selected.availableSizes,
    sizeChart,
    // JSON-LD never states it; the document pass below fills it in.
    modelHeightCm: null,
  };
}

/**
 * The whole of tier 1: document in, `Product` out.
 *
 * Retailer-agnostic by design. If a page publishes a ProductGroup, this works
 * on it whether or not anyone has written an adapter for that site — which is
 * what lets an unsupported retailer function the moment the user grants it a
 * host permission.
 */
export function extractProductFromDocument(doc: Document, options: ExtractOptions): Product | null {
  const group = findProductGroup(parseJsonLdBlocks(doc));
  if (!group) return null;
  const product = productFromProductGroup(group, options);
  if (!product) return null;

  // The model's height lives in page prose ("Model height: 189 cm"), not in
  // the structured data — so it is read from the document, where we have one.
  return { ...product, modelHeightCm: extractModelHeightCm(doc.body?.textContent ?? '') };
}

/**
 * Re-select a colourway by its stable key, refreshing every derived field.
 *
 * Keyed rather than named because two colourways can share a colour name.
 */
export function withSelectedColorway(product: Product, key: string): Product {
  const colorway = product.colorways.find((c) => c.key === key);
  if (!colorway) return product;

  const modelWorn = bestModelWornImage(colorway.imageCandidates);

  return {
    ...product,
    selectedColor: colorway.color,
    selectedColorwayKey: colorway.key,
    price: colorway.price,
    currency: colorway.currency,
    imageUrls: colorway.imageUrls,
    imageCandidates: colorway.imageCandidates,
    modelWornImageUrl: modelWorn?.url ?? null,
    availableSizes: colorway.availableSizes,
  };
}

/**
 * Re-select by colour name.
 *
 * Convenience for UIs that only know the display name. Ambiguous where a
 * retailer reuses a name across articles — it takes the first match — so
 * prefer `withSelectedColorway` wherever a key is available.
 */
export function withSelectedColor(product: Product, color: string): Product {
  const colorway = product.colorways.find((c) => c.color === color);
  return colorway ? withSelectedColorway(product, colorway.key) : product;
}
