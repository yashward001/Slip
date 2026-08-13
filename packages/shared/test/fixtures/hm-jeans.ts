import type { JsonLdProductGroup, JsonLdVariant } from '../../src/extract/jsonld.js';

/**
 * H&M Wide-Leg Jeans — `productpage.1348295003.html`.
 *
 * The ProductGroup block itself was not captured, so this is reconstructed —
 * but to the **real** counts and the real article/SKU/URL relationships
 * observed on the live page, which are what the parser actually keys on:
 *
 *   - 48 variants, 3 distinct colour *names*, 12 distinct size strings
 *   - Dark denim blue: 24 variants — because it is **two articles**,
 *     1348295002 and 1348295003, sharing one colour name. Same name, same
 *     price, same description; different images and different offers.url.
 *   - Denim black: 12, Denim gray: 12
 *   - 42 InStock, 6 OutOfStock
 *
 * Verified pairing on size 32/32, Dark denim blue:
 *   sku 1348295002029 → productpage.1348295002.html
 *   sku 1348295003029 → productpage.1348295003.html
 *
 * That collision is the whole reason `groupByColor` keys on article id rather
 * than colour name. Grouping by name yields 3 colourways with every size
 * duplicated and an arbitrary garment image; the correct answer is **4**.
 */

/** Four distinct articles across three colour names. */
const ARTICLES = [
  { articleId: '1348295002', color: 'Dark denim blue' },
  { articleId: '1348295003', color: 'Dark denim blue' },
  { articleId: '1348295004', color: 'Denim black' },
  { articleId: '1348295005', color: 'Denim gray' },
];

/** The 12 size strings, waist/inseam in inches. */
export const HM_SIZES = [
  '28/30',
  '28/32',
  '30/30',
  '30/32',
  '31/32',
  '32/30',
  '32/32',
  '32/34',
  '33/32',
  '34/32',
  '34/34',
  '36/32',
];

/** H&M size codes are the trailing three digits of the SKU. */
const SIZE_CODES: Record<string, string> = Object.fromEntries(
  HM_SIZES.map((size, index) => [size, String(index + 20).padStart(3, '0')]),
);
// The captured SKU 1348295003029 is size 32/32, so pin that one exactly.
SIZE_CODES['32/32'] = '029';

/** 6 of 48 are sold out, spread across articles. */
const OUT_OF_STOCK = new Set([
  '1348295002:28/30',
  '1348295002:36/32',
  '1348295003:28/30',
  '1348295004:34/34',
  '1348295005:28/32',
  '1348295005:36/32',
]);

function variantsFor(article: { articleId: string; color: string }): JsonLdVariant[] {
  return HM_SIZES.map((size) => ({
    '@type': 'Product',
    // H&M SKUs concatenate: {articleId}{sizeCode}, no separator.
    sku: `${article.articleId}${SIZE_CODES[size]}`,
    name: `Wide-Leg Jeans - ${article.color} - ${size}`,
    color: article.color,
    size,
    image: [
      `https://image.hm.com/assets/hm/${article.articleId}/model-front.jpg`,
      `https://image.hm.com/assets/hm/${article.articleId}/model-back.jpg`,
      `https://image.hm.com/assets/hm/${article.articleId}/stillLife-front.jpg`,
      `https://image.hm.com/assets/hm/${article.articleId}/detail-pocket.jpg`,
    ],
    offers: {
      '@type': 'Offer',
      price: 34.99,
      priceCurrency: 'USD',
      availability: OUT_OF_STOCK.has(`${article.articleId}:${size}`)
        ? 'https://schema.org/OutOfStock'
        : 'https://schema.org/InStock',
      // The field that distinguishes the two Dark denim blue articles.
      url: `https://www2.hm.com/en_us/productpage.${article.articleId}.html`,
    },
  }));
}

export const HM_JEANS_PRODUCT_GROUP: JsonLdProductGroup = {
  '@context': 'https://schema.org',
  '@type': 'ProductGroup',
  name: 'Wide-Leg Jeans',
  description: '5-pocket jeans in washed denim with a regular waist and wide legs.',
  brand: { '@type': 'Brand', name: 'H&M' },
  productGroupID: '1348295003',
  material: '99% Cotton, 1% Elastane',
  variesBy: ['https://schema.org/size', 'https://schema.org/color'],
  audience: { suggestedGender: 'male' },
  hasVariant: ARTICLES.flatMap(variantsFor),
};

export const HM_EXPECTED = {
  variantCount: 48,
  /** Distinct colour *names* — the number a naive grouping would produce. */
  colorNameCount: 3,
  /** Distinct articles — the correct number of colourways. */
  colorwayCount: 4,
  sizeCount: 12,
  inStock: 42,
  outOfStock: 6,
  darkDenimBlueVariants: 24,
};
