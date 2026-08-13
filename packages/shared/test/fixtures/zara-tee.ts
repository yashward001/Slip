import type { JsonLdProductGroup, JsonLdVariant } from '../../src/extract/jsonld.js';
import type { ZaraMeasureGuideResponse } from '../../src/adapters/zara.js';

/**
 * Zara tee — `regular-fit-boat-neck-t-shirt-p04231305.html`.
 *
 * RECONSTRUCTED from observed structure and values: sizes S/M/L/XL, 7 images,
 * `additionalProperty` carrying composition, product id `550329804`, variant
 * SKUs shaped `550329804-422-2`.
 */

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

/**
 * The measure-guide response.
 *
 * `sizeGuideInfo: null` and `measureGuideInfo` populated is the observed state
 * for this product, and is what makes `basis: 'garment'` a *read* rather than
 * an inference.
 *
 * Chest values are the observed S 56.0 / M 58.0 / L 60.0 / XL 62.0 cm — flat
 * half-measures, which the parser doubles into circumferences.
 */
export const ZARA_MEASURE_GUIDE: ZaraMeasureGuideResponse = {
  sizeGuideInfo: null,
  measureGuideInfo: {
    name: 'BOAT NECK REGULAR FIT T-SHIRT',
    sizes: [
      { id: '2', name: 'S', measures: measures(56.0, 66.0, 19.0, 43.0, 19.5) },
      { id: '3', name: 'M', measures: measures(58.0, 68.0, 20.0, 45.0, 20.5) },
      { id: '4', name: 'L', measures: measures(60.0, 70.0, 21.0, 47.0, 21.5) },
      { id: '5', name: 'XL', measures: measures(62.0, 72.0, 22.0, 49.0, 22.5) },
    ],
  },
};

/** Build the five observed zones for a size. */
function measures(
  chest: number,
  frontLength: number,
  sleeveLength: number,
  backWidth: number,
  armWidth: number,
) {
  const dim = (cm: number) => [
    { unitId: 'cm', value: cm.toFixed(1) },
    { unitId: 'in', value: (cm / 2.54).toFixed(1) },
  ];

  return [
    { zoneId: 'A', tableTitleZone: 'zone-name-chest', dimensions: dim(chest) },
    { zoneId: 'B', tableTitleZone: 'zone-name-front-length', dimensions: dim(frontLength) },
    { zoneId: 'C', tableTitleZone: 'zone-name-sleeve-length', dimensions: dim(sleeveLength) },
    { zoneId: 'D', tableTitleZone: 'zone-name-back-width', dimensions: dim(backWidth) },
    { zoneId: 'E', tableTitleZone: 'zone-name-arm-width', dimensions: dim(armWidth) },
  ];
}

/** A body-basis response, for testing basis resolution and the both-present rule. */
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
