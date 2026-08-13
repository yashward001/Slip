import type { JsonLdProductGroup, JsonLdVariant } from '../../src/extract/jsonld.js';
import type { ZaraMeasureGuideResponse } from '../../src/adapters/zara.js';
import topsGuide from './captured/zara-tops-measure-guide.json' with { type: 'json' };
import bottomsGuide from './captured/zara-bottoms-measure-guide.json' with { type: 'json' };

/**
 * Zara fixtures.
 *
 * The two measure-guide payloads are **captured verbatim** from the live
 * endpoint — see the `_captured` block in each JSON file. The ProductGroup
 * blocks are reconstructed to observed values (S–XL, 7 images, product id
 * 550329804, SKUs shaped `550329804-422-2`).
 */

/** Captured: BOAT NECK REGULAR FIT T-SHIRT, colour product id 550329804. */
export const ZARA_TOPS_MEASURE_GUIDE = topsGuide as ZaraMeasureGuideResponse;

/**
 * Captured: LOOSE FIT JEANS, colourway product id 556169732.
 *
 * Note the parent product id is 556140702 — passing *that* to the endpoint
 * returns nothing, which is why `resolveProductId` reads the colour-level id.
 */
export const ZARA_BOTTOMS_MEASURE_GUIDE = bottomsGuide as ZaraMeasureGuideResponse;

const SIZES = ['S', 'M', 'L', 'XL'];

/** 7 images, as observed. Lead shot on-model, then details. */
const IMAGES = [
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_1_1_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_2_1_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_2_2_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_2_3_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_2_4_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_6_1_1.jpg',
  'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_6_2_1.jpg',
];

const variants: JsonLdVariant[] = SIZES.map((size, index) => ({
  '@type': 'Product',
  sku: `550329804-422-${index}`,
  name: `REGULAR FIT BOAT NECK T-SHIRT - ${size}`,
  color: 'Ecru',
  size,
  image: IMAGES,
  offers: {
    '@type': 'Offer',
    price: 29.9,
    priceCurrency: 'USD',
    availability: 'https://schema.org/InStock',
    url: 'https://www.zara.com/us/en/regular-fit-boat-neck-t-shirt-p04231305.html',
  },
}));

export const ZARA_TEE_PRODUCT_GROUP: JsonLdProductGroup = {
  '@context': 'https://schema.org',
  '@type': 'ProductGroup',
  name: 'REGULAR FIT BOAT NECK T-SHIRT',
  description: 'Regular fit T-shirt. Boat neck and short sleeves.',
  brand: { '@type': 'Brand', name: 'Zara' },
  productGroupID: '550329804',
  material: '100% cotton',
  variesBy: ['https://schema.org/size'],
  hasVariant: variants,
  additionalProperty: [{ '@type': 'PropertyValue', name: 'Composition', value: '100% cotton' }],
};

/** Zara bottoms label sizes, as published: `"28 (US 28)"`. */
export const ZARA_BOTTOMS_SIZES = [
  '28 (US 28)',
  '29 (US 29)',
  '30 (US 30)',
  '31 (US 31)',
  '32 (US 32)',
  '34 (US 34)',
  '36 (US 36)',
];

/**
 * A synthetic body-basis response, for testing basis resolution and the
 * both-present rule. Zara published `sizeGuideInfo: null` on both captured
 * products, so this shape has not been seen live.
 */
export const ZARA_BODY_GUIDE: ZaraMeasureGuideResponse = {
  sizeGuideInfo: {
    name: 'BODY MEASUREMENTS',
    sizes: [
      { id: '2', name: 'S', measures: bodyMeasures(88) },
      { id: '3', name: 'M', measures: bodyMeasures(94) },
      { id: '4', name: 'L', measures: bodyMeasures(100) },
    ],
  },
  measureGuideInfo: null,
};

function bodyMeasures(chest: number) {
  return [
    {
      zoneId: 'A',
      tableTitleZone: 'zone-name-chest',
      dimensions: [
        { unitId: 'cm', value: chest.toFixed(1) },
        { unitId: 'in', value: (chest / 2.54).toFixed(1) },
      ],
    },
  ];
}
