import type { BodyMeasurements, CartItem, FitEstimate, Product, SizeChart } from '@slip/shared';

/**
 * Mock fixtures backing the stubbed routes.
 *
 * These exist so the extension and mobile app can be built against real,
 * correctly-typed responses before any feature logic lands. Every value here
 * is plausible but invented. Delete this module once the routes are real —
 * if it is still imported at demo time, something is not wired up.
 */

export const MOCK_PRODUCT: Product = {
  id: 'mock-product-1',
  retailer: 'zara',
  productUrl: 'https://www.zara.com/us/en/mock-oversized-poplin-shirt-p00000000.html',
  title: 'Oversized Poplin Shirt',
  brand: 'Zara',
  price: 45.9,
  currency: 'USD',
  imageUrls: ['https://static.example.com/mock/shirt-front.jpg'],
  availableSizes: ['XS', 'S', 'M', 'L', 'XL'],
  sizeChart: null,
};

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

export const MOCK_MEASUREMENTS: BodyMeasurements = {
  shoulderWidthCm: 41.2,
  chestCm: 93.5,
  waistCm: 78.0,
  hipCm: 96.4,
  inseamCm: 79.1,
  armLengthCm: 58.7,
  torsoLengthCm: 52.3,
};

/** One mock estimate per size, so `/fit` can return a full ranked list. */
export function mockFitEstimate(size: string): FitEstimate {
  const bySize: Record<string, { verdict: FitEstimate['verdict']; confidence: number }> = {
    XS: { verdict: 'too_small', confidence: 0.82 },
    S: { verdict: 'snug', confidence: 0.76 },
    M: { verdict: 'good', confidence: 0.71 },
    L: { verdict: 'loose', confidence: 0.68 },
    XL: { verdict: 'too_large', confidence: 0.74 },
  };
  const entry = bySize[size] ?? { verdict: 'good' as const, confidence: 0.5 };

  return {
    size,
    verdict: entry.verdict,
    confidence: entry.confidence,
    perMeasurementDeltas: [
      {
        measurement: 'chest',
        bodyCm: MOCK_MEASUREMENTS.chestCm,
        garmentCm: MOCK_SIZE_CHART.measurements[size]?.chest ?? MOCK_MEASUREMENTS.chestCm,
        deltaCm:
          (MOCK_SIZE_CHART.measurements[size]?.chest ?? MOCK_MEASUREMENTS.chestCm) -
          MOCK_MEASUREMENTS.chestCm,
        chartUnit: 'cm',
      },
      {
        measurement: 'shoulder',
        bodyCm: MOCK_MEASUREMENTS.shoulderWidthCm,
        garmentCm:
          MOCK_SIZE_CHART.measurements[size]?.shoulder ?? MOCK_MEASUREMENTS.shoulderWidthCm,
        deltaCm:
          (MOCK_SIZE_CHART.measurements[size]?.shoulder ?? MOCK_MEASUREMENTS.shoulderWidthCm) -
          MOCK_MEASUREMENTS.shoulderWidthCm,
        chartUnit: 'cm',
      },
    ],
    rationale: `MOCK — no fit math has run. Size ${size} placeholder verdict.`,
  };
}

export const MOCK_CART_ITEMS: CartItem[] = [
  {
    id: 'mock-cart-item-1',
    userId: 'mock-user',
    product: MOCK_PRODUCT,
    selectedSize: 'M',
    fitEstimate: mockFitEstimate('M'),
    tryOnImageUrl: null,
    addedAt: '2026-01-01T00:00:00.000Z',
  },
];
