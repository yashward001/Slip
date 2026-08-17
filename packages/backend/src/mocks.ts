import type { CartItem, Product, SizeChart } from '@slip/shared';
import { rankImages } from '@slip/shared';

/**
 * Mock fixtures for the routes that are still stubbed.
 *
 * Shrinking, by design. `/fit` and `/vto` no longer appear here — they run
 * real logic now. What remains backs `/cart` (pending auth) and the LLM
 * size-chart fallback. Every value is plausible but invented; if this module
 * still has importers at demo time, those paths are not wired up.
 */

const MOCK_IMAGES = [
  'https://static.example.com/mock/shirt-on-model.jpg',
  'https://static.example.com/mock/shirt-front.jpg',
];

export const MOCK_PRODUCT: Product = {
  id: 'mock-product-1',
  retailer: 'zara',
  productUrl: 'https://www.zara.com/us/en/mock-oversized-poplin-shirt-p00000000.html',
  title: 'Oversized Poplin Shirt',
  brand: 'Zara',
  price: 45.9,
  currency: 'USD',
  imageUrls: MOCK_IMAGES,
  modelWornImageUrl: 'https://static.example.com/mock/shirt-on-model.jpg',
  modelHeightCm: null,
  imageCandidates: rankImages(MOCK_IMAGES),
  colorways: [
    {
      key: '550329804::Ecru',
      articleId: '550329804',
      color: 'Ecru',
      colorId: '001',
      productUrl: 'https://www.zara.com/us/en/mock-oversized-poplin-shirt-p00000000.html',
      imageUrls: MOCK_IMAGES,
      imageCandidates: rankImages(MOCK_IMAGES),
      availableSizes: ['XS', 'S', 'M', 'L', 'XL'],
      price: 45.9,
      currency: 'USD',
    },
  ],
  selectedColor: 'Ecru',
  selectedColorwayKey: '550329804::Ecru',
  availableSizes: ['XS', 'S', 'M', 'L', 'XL'],
  sizeChart: null,
};

/**
 * Returned by the stubbed `/parse-size-chart`.
 *
 * `basis` is stated rather than left unknown so the fit engine has something
 * unambiguous to work with while the LLM parser is unimplemented. A real parse
 * should return `'unknown'` whenever the page does not actually say.
 */
export const MOCK_SIZE_CHART: SizeChart = {
  garmentType: 'top',
  unit: 'cm',
  basis: 'body',
  source: 'adapter',
  measurements: {
    XS: { chest: 84, waist: 66, shoulder: 38, length: 66 },
    S: { chest: 88, waist: 70, shoulder: 39.5, length: 68 },
    M: { chest: 94, waist: 76, shoulder: 41, length: 70 },
    L: { chest: 100, waist: 82, shoulder: 42.5, length: 72 },
    XL: { chest: 108, waist: 90, shoulder: 44, length: 74 },
  },
};

export const MOCK_CART_ITEMS: CartItem[] = [
  {
    id: 'mock-cart-item-1',
    userId: 'local-user',
    product: MOCK_PRODUCT,
    selectedSize: 'M',
    fitEstimate: null,
    tryOnImageUrl: null,
    addedAt: '2026-01-01T00:00:00.000Z',
  },
];
