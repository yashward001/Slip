import type { JsonLdProductGroup, JsonLdVariant } from '../../src/extract/jsonld.js';

/**
 * H&M jeans — `productpage.1348295003.html`.
 *
 * RECONSTRUCTED, not captured. Field names and the ProductGroup structure come
 * from the live markup; image URLs and prices are plausible stand-ins.
 *
 * ## On the counts
 *
 * The observation was "48 variants, 3 colors, 12 sizes", which does not
 * multiply — 3 × 12 = 36. Reconciled here as **16 declared sizes × 3 colours =
 * 48 variants, of which 12 per colour are in stock**, which makes all three
 * numbers true simultaneously and is the reading that matches how H&M
 * publishes sold-out sizes (present in `hasVariant`, marked `OutOfStock`).
 *
 * Worth confirming against a captured payload — if the real page has 4 colours
 * or 16 stocked sizes instead, this fixture should follow it.
 */

const COLORS = [
  { name: 'Denim blue', id: '001' },
  { name: 'Black', id: '002' },
  { name: 'Light denim blue', id: '003' },
];

const WAISTS = [28, 30, 32, 34];
const INSEAMS = [30, 32, 34, 36];

/** 16 declared waist/inseam combinations per colour. */
export const DECLARED_SIZES: string[] = WAISTS.flatMap((w) => INSEAMS.map((l) => `${w}/${l}`));

/** The 4 longest inseams in the largest waists are sold out — 12 remain. */
const OUT_OF_STOCK = new Set(['28/36', '30/36', '32/36', '34/36']);

function variantsFor(color: { name: string; id: string }): JsonLdVariant[] {
  return DECLARED_SIZES.map((size, index) => ({
    '@type': 'Product',
    sku: `1348295003-${color.id}-${index}`,
    name: `Slim Jeans - ${color.name} - ${size}`,
    color: color.name,
    size,
    image: [
      `https://image.hm.com/assets/hm/1348295003/${color.id}/model-front.jpg`,
      `https://image.hm.com/assets/hm/1348295003/${color.id}/model-back.jpg`,
      `https://image.hm.com/assets/hm/1348295003/${color.id}/stillLife-front.jpg`,
      `https://image.hm.com/assets/hm/1348295003/${color.id}/detail-pocket.jpg`,
    ],
    offers: {
      '@type': 'Offer',
      price: 34.99,
      priceCurrency: 'USD',
      availability: OUT_OF_STOCK.has(size)
        ? 'https://schema.org/OutOfStock'
        : 'https://schema.org/InStock',
      url: 'https://www2.hm.com/en_us/productpage.1348295003.html',
    },
  }));
}

export const HM_JEANS_PRODUCT_GROUP: JsonLdProductGroup = {
  '@context': 'https://schema.org',
  '@type': 'ProductGroup',
  name: 'Slim Jeans',
  description: '5-pocket jeans in washed denim with a regular waist and slim legs.',
  brand: { '@type': 'Brand', name: 'H&M' },
  productGroupID: '1348295003',
  material: '99% Cotton, 1% Elastane',
  variesBy: ['https://schema.org/size', 'https://schema.org/color'],
  audience: { suggestedGender: 'male' },
  hasVariant: COLORS.flatMap(variantsFor),
};

export const HM_EXPECTED = {
  variantCount: 48,
  colorCount: 3,
  declaredSizesPerColor: 16,
  inStockSizesPerColor: 12,
};
