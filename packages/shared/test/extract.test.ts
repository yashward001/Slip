import { describe, expect, it } from 'vitest';
import {
  groupByColor,
  productFromProductGroup,
  withSelectedColor,
} from '../src/extract/product-group.js';
import { findProductGroup, isAvailable, typeOf } from '../src/extract/jsonld.js';
import { rankImages, bestModelWornImage } from '../src/extract/images.js';
import {
  isNumericSizing,
  parseNumericSize,
  sizeChartFromNumericSizes,
  guessGarmentType,
} from '../src/extract/sizes.js';
import { DECLARED_SIZES, HM_EXPECTED, HM_JEANS_PRODUCT_GROUP } from './fixtures/hm-jeans.js';
import { ZARA_TEE_PRODUCT_GROUP } from './fixtures/zara-tee.js';

const HM_URL = 'https://www2.hm.com/en_us/productpage.1348295003.html';
const ZARA_URL = 'https://www.zara.com/us/en/regular-fit-boat-neck-t-shirt-p04231305.html';

describe('JSON-LD node handling', () => {
  it('reads @type whether string or array', () => {
    expect(typeOf({ '@type': 'ProductGroup' })).toEqual(['ProductGroup']);
    expect(typeOf({ '@type': ['Product', 'ProductGroup'] })).toEqual(['Product', 'ProductGroup']);
    expect(typeOf({})).toEqual([]);
    expect(typeOf(null)).toEqual([]);
  });

  it('picks the ProductGroup that actually has variants', () => {
    // A page carries several blocks; a stub ProductGroup must not win over the
    // real one, or the product comes out with no sizes.
    const nodes = [
      { '@type': 'BreadcrumbList' },
      { '@type': 'ProductGroup', name: 'Stub with no variants' },
      HM_JEANS_PRODUCT_GROUP,
    ];
    expect(findProductGroup(nodes)?.name).toBe('Slim Jeans');
  });

  it('falls back to a Product that carries hasVariant', () => {
    const nodes = [{ '@type': 'Product', name: 'Typed as Product', hasVariant: [{ size: 'M' }] }];
    expect(findProductGroup(nodes)?.name).toBe('Typed as Product');
  });

  it('returns null when nothing has variants', () => {
    expect(findProductGroup([{ '@type': 'Product', name: 'No variants' }])).toBeNull();
  });

  it('treats a missing availability as in stock', () => {
    // Dropping a variant because the retailer omitted an optional field would
    // silently shrink the size list.
    expect(isAvailable({ size: 'M' })).toBe(true);
    expect(isAvailable({ size: 'M', offers: { availability: 'https://schema.org/InStock' } })).toBe(
      true,
    );
    expect(isAvailable({ size: 'M', offers: { availability: 'InStock' } })).toBe(true);
    expect(
      isAvailable({ size: 'M', offers: { availability: 'https://schema.org/OutOfStock' } }),
    ).toBe(false);
  });
});

describe('variant grouping — H&M jeans', () => {
  it('has the fixture counts the live page showed', () => {
    expect(HM_JEANS_PRODUCT_GROUP.hasVariant).toHaveLength(HM_EXPECTED.variantCount);
  });

  it('groups 48 variants into 3 colourways', () => {
    const colorways = groupByColor(HM_JEANS_PRODUCT_GROUP.hasVariant!);
    expect(colorways).toHaveLength(HM_EXPECTED.colorCount);
    expect(colorways.map((c) => c.color)).toEqual(['Denim blue', 'Black', 'Light denim blue']);
  });

  it('filters out-of-stock sizes, leaving 12 of 16', () => {
    const colorways = groupByColor(HM_JEANS_PRODUCT_GROUP.hasVariant!);
    for (const colorway of colorways) {
      expect(colorway.availableSizes).toHaveLength(HM_EXPECTED.inStockSizesPerColor);
      expect(colorway.availableSizes).not.toContain('28/36');
    }
    expect(DECLARED_SIZES).toHaveLength(HM_EXPECTED.declaredSizesPerColor);
  });

  it('dedups images across the sizes of one colourway', () => {
    // Every size repeats the same 4 image URLs; the colourway has 4, not 64.
    const colorways = groupByColor(HM_JEANS_PRODUCT_GROUP.hasVariant!);
    expect(colorways[0]!.imageUrls).toHaveLength(4);
  });

  it('keeps colourways separate rather than pooling images', () => {
    const colorways = groupByColor(HM_JEANS_PRODUCT_GROUP.hasVariant!);
    const [first, second] = colorways;
    expect(first!.imageUrls.some((url) => second!.imageUrls.includes(url))).toBe(false);
  });

  it('derives a colour id from the SKU', () => {
    const colorways = groupByColor(HM_JEANS_PRODUCT_GROUP.hasVariant!);
    expect(colorways[0]!.colorId).toBe('001');
  });
});

describe('product extraction', () => {
  it('builds a Product with the selected colourway resolved flat', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, {
      productUrl: HM_URL,
      retailer: 'hm',
    })!;

    expect(product.id).toBe('1348295003');
    expect(product.brand).toBe('H&M');
    expect(product.selectedColor).toBe('Denim blue');
    expect(product.availableSizes).toEqual(product.colorways[0]!.availableSizes);
    expect(product.imageUrls).toEqual(product.colorways[0]!.imageUrls);
  });

  it('strips query params from the canonical URL', () => {
    const product = productFromProductGroup(ZARA_TEE_PRODUCT_GROUP, {
      productUrl: `${ZARA_URL}?v1=550329804&utm_source=x`,
    })!;
    expect(product.productUrl).toBe(ZARA_URL);
  });

  it('honours a preferred colour', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, {
      productUrl: HM_URL,
      preferredColor: 'Black',
    })!;
    expect(product.selectedColor).toBe('Black');
    expect(product.imageUrls[0]).toContain('/002/');
  });

  it('re-selects a colourway and refreshes every derived field', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, { productUrl: HM_URL })!;
    const black = withSelectedColor(product, 'Black');

    expect(black.selectedColor).toBe('Black');
    expect(black.imageUrls[0]).toContain('/002/');
    expect(black.imageCandidates[0]!.url).toBe(
      black.imageUrls.find((u) => u.includes('model-front')),
    );
  });

  it('returns null rather than a half-filled product', () => {
    expect(productFromProductGroup({ hasVariant: [] }, { productUrl: HM_URL })).toBeNull();
    expect(
      productFromProductGroup(
        { hasVariant: [{ color: 'Blue', size: undefined }] },
        { productUrl: HM_URL },
      ),
    ).toBeNull();
  });

  it('extracts the Zara tee with 7 images and S–XL', () => {
    const product = productFromProductGroup(ZARA_TEE_PRODUCT_GROUP, {
      productUrl: ZARA_URL,
      retailer: 'zara',
    })!;

    expect(product.availableSizes).toEqual(['S', 'M', 'L', 'XL']);
    expect(product.imageUrls).toHaveLength(7);
    expect(product.colorways).toHaveLength(1);
  });
});

describe('image ranking', () => {
  it('scores an explicit model URL above a lead image', () => {
    const ranked = rankImages([
      'https://cdn.example/stillLife-front.jpg',
      'https://cdn.example/model-front.jpg',
    ]);
    expect(ranked[0]!.url).toContain('model-front');
    expect(ranked[0]!.confidence).toBeGreaterThan(ranked[1]!.confidence);
  });

  it('demotes flat/detail shots below everything', () => {
    const ranked = rankImages([
      'https://cdn.example/packshot.jpg',
      'https://cdn.example/anonymous-2.jpg',
    ]);
    expect(ranked[0]!.url).toContain('anonymous-2');
  });

  it('treats a signal-free lead image as a plausible model shot', () => {
    const ranked = rankImages(['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg']);
    expect(ranked[0]!.url).toContain('a.jpg');
    expect(bestModelWornImage(ranked)).not.toBeNull();
  });

  it('returns null when nothing clears the worn threshold', () => {
    const ranked = rankImages(['https://cdn.example/flatlay.jpg']);
    expect(bestModelWornImage(ranked)).toBeNull();
  });

  it('is stable within equal confidence', () => {
    const urls = ['https://cdn.example/x-2.jpg', 'https://cdn.example/x-3.jpg'];
    expect(rankImages(urls).map((c) => c.url)).toEqual(urls);
  });
});

describe('numeric size parsing', () => {
  it('parses the separators retailers actually use', () => {
    expect(parseNumericSize('32/32')).toEqual({ waistIn: 32, inseamIn: 32 });
    expect(parseNumericSize('28/30')).toEqual({ waistIn: 28, inseamIn: 30 });
    expect(parseNumericSize('34x34')).toEqual({ waistIn: 34, inseamIn: 34 });
    expect(parseNumericSize('W32L30')).toEqual({ waistIn: 32, inseamIn: 30 });
    expect(parseNumericSize(' 30 / 32 ')).toEqual({ waistIn: 30, inseamIn: 32 });
  });

  it('rejects labels that are not waist/inseam', () => {
    // A fractional size must not become a 1-inch waist.
    expect(parseNumericSize('1/2')).toBeNull();
    expect(parseNumericSize('M')).toBeNull();
    expect(parseNumericSize('EU 38')).toBeNull();
    expect(parseNumericSize('99/99')).toBeNull();
  });

  it('detects numeric sizing from a majority', () => {
    expect(isNumericSizing(DECLARED_SIZES)).toBe(true);
    expect(isNumericSizing(['S', 'M', 'L'])).toBe(false);
    expect(isNumericSizing([])).toBe(false);
  });

  it('builds a body-basis chart in cm from W/L labels alone', () => {
    const chart = sizeChartFromNumericSizes(['32/32', '34/30'])!;

    expect(chart.basis).toBe('body');
    expect(chart.unit).toBe('cm');
    expect(chart.source).toBe('derived-from-size-label');
    expect(chart.garmentType).toBe('bottom');
    expect(chart.measurements['32/32']!.waist).toBeCloseTo(81.28, 2);
    expect(chart.measurements['34/30']!.inseam).toBeCloseTo(76.2, 2);
  });

  it('gives H&M jeans a usable chart with no size guide scraped at all', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, { productUrl: HM_URL })!;
    expect(product.sizeChart).not.toBeNull();
    expect(product.sizeChart!.source).toBe('derived-from-size-label');
    expect(Object.keys(product.sizeChart!.measurements)).toHaveLength(12);
  });

  it('does not invent a chart for alpha sizes', () => {
    const product = productFromProductGroup(ZARA_TEE_PRODUCT_GROUP, { productUrl: ZARA_URL })!;
    expect(product.sizeChart).toBeNull();
  });

  it('guesses garment type conservatively', () => {
    expect(guessGarmentType('Slim Jeans')).toBe('bottom');
    expect(guessGarmentType('REGULAR FIT BOAT NECK T-SHIRT')).toBe('top');
    expect(guessGarmentType('Wool Blend Coat')).toBe('outerwear');
    expect(guessGarmentType('Midi Dress')).toBe('dress');
    // Reaching would apply the wrong ease band; 'unknown' is hedged on purpose.
    expect(guessGarmentType('Something Unrecognisable')).toBe('unknown');
  });
});
