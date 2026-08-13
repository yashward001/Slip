import type { JsonLdProductGroup } from '../../src/extract/jsonld.js';
import productGroup from './captured/hm-productgroup-1348295.json' with { type: 'json' };

/**
 * H&M Wide-Leg Jeans — **captured verbatim** from the live page's
 * `script[type=application/ld+json]`. All 48 variants.
 *
 * The key case for colourway grouping: **4 distinct articles, 3 distinct
 * colour names.** `1348295002` and `1348295003` are both "Dark denim blue",
 * with different images and different `offers.url`.
 *
 * Grouping by colour name yields 3 colourways with every size duplicated and
 * an arbitrary garment image. Grouping by article yields the correct 4.
 *
 * Note the variants carry `image` as a **string**, not an array — which is
 * exactly why `imagesOf` normalises both shapes.
 */
export const HM_JEANS_PRODUCT_GROUP = productGroup as unknown as JsonLdProductGroup;

/** The 12 size strings, waist/inseam in inches. */
export const HM_SIZES = [
  '28/30',
  '28/32',
  '29/32',
  '30/30',
  '30/32',
  '31/32',
  '32/30',
  '32/32',
  '33/32',
  '34/32',
  '36/32',
  '38/32',
];

export const HM_EXPECTED = {
  variantCount: 48,
  /** Distinct colour *names* — what a naive grouping would produce. */
  colorNameCount: 3,
  /** Distinct articles — the correct number of colourways. */
  colorwayCount: 4,
  sizeCount: 12,
  inStock: 42,
  outOfStock: 6,
  darkDenimBlueVariants: 24,
  /** Article ids, in page order. */
  articles: ['1348295001', '1348295002', '1348295003', '1348295004'],
  /** The two articles sharing the "Dark denim blue" name. */
  collidingArticles: ['1348295002', '1348295003'],
  /** Out-of-stock counts per article. */
  outOfStockByArticle: {
    '1348295001': 0,
    '1348295002': 1,
    '1348295003': 4,
    '1348295004': 1,
  },
};
