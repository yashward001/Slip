import { describe, expect, it } from 'vitest';
import { groupByColor, productFromProductGroup } from '../src/extract/product-group.js';
import { articleIdFromSku, articleIdFromUrl, articleIdOf } from '../src/extract/article.js';
import { HM_EXPECTED, HM_JEANS_PRODUCT_GROUP, HM_SIZES } from './fixtures/hm-jeans.js';

const HM_URL = 'https://www2.hm.com/en_us/productpage.1348295003.html';

/**
 * Regression tests for the colour-name grouping bug.
 *
 * H&M ships 1348295002 and 1348295003 under one colour name, "Dark denim
 * blue". Grouping by name merged them into a single colourway holding both
 * articles' variants — every size duplicated, and an arbitrary winner for the
 * garment image sent to the VTO API as `ref_file_url`. The user would try on a
 * garment they were not looking at, with nothing anywhere reporting an error.
 */
describe('colourway grouping — the two-articles-one-name bug', () => {
  const variants = HM_JEANS_PRODUCT_GROUP.hasVariant!;

  it('starts from the real captured counts', () => {
    expect(variants).toHaveLength(HM_EXPECTED.variantCount);

    const names = new Set(variants.map((v) => v.color));
    expect(names.size).toBe(HM_EXPECTED.colorNameCount);

    const sizes = new Set(variants.map((v) => v.size));
    expect(sizes.size).toBe(HM_EXPECTED.sizeCount);

    const darkBlue = variants.filter((v) => v.color === 'Dark denim blue');
    expect(darkBlue).toHaveLength(HM_EXPECTED.darkDenimBlueVariants);
  });

  it('yields 4 colourways, not 3', () => {
    // The headline assertion. Three colour names, four actual products.
    const colorways = groupByColor(variants);
    expect(colorways).toHaveLength(HM_EXPECTED.colorwayCount);
  });

  it('splits the two Dark denim blue articles apart', () => {
    const colorways = groupByColor(variants);
    const darkBlue = colorways.filter((c) => c.color === 'Dark denim blue');

    expect(darkBlue).toHaveLength(2);
    expect(darkBlue.map((c) => c.articleId).sort()).toEqual(HM_EXPECTED.collidingArticles);

    // 24 variants under one name — the merge this test exists to prevent.
    const merged = variants.filter((v) => v.color === 'Dark denim blue');
    expect(merged).toHaveLength(HM_EXPECTED.darkDenimBlueVariants);
  });

  it('never puts a duplicate size in one colourway', () => {
    // This is what the bug produced: 24 variants over 12 sizes in one group.
    for (const colorway of groupByColor(variants)) {
      const unique = new Set(colorway.availableSizes);
      expect(unique.size).toBe(colorway.availableSizes.length);
    }
  });

  it('keeps each article on its own images', () => {
    const colorways = groupByColor(variants);
    const [a, b] = colorways.filter((c) => c.color === 'Dark denim blue');

    // The captured images: cc77... for 1348295002, 73db... for 1348295003.
    expect(a!.imageUrls[0]).toContain('cc7727ed');
    expect(b!.imageUrls[0]).toContain('73dbe072');
    // No overlap — this is what makes the VTO garment image deterministic.
    expect(a!.imageUrls.some((url) => b!.imageUrls.includes(url))).toBe(false);
  });

  it('records the distinct product URL per colourway', () => {
    const colorways = groupByColor(variants);
    const urls = colorways.map((c) => c.productUrl);
    expect(new Set(urls).size).toBe(HM_EXPECTED.colorwayCount);
    expect(urls).toContain('https://www2.hm.com/en_us/productpage.1348295002.html');
    expect(urls).toContain('https://www2.hm.com/en_us/productpage.1348295003.html');
  });

  it('finds every article in page order', () => {
    const colorways = groupByColor(variants);
    expect(colorways.map((c) => c.articleId)).toEqual(HM_EXPECTED.articles);
  });

  it('applies out-of-stock per article, not per colour name', () => {
    // The two Dark denim blue articles have different sold-out sizes (1 vs 4).
    // Merging them would smear both sets across a single size list.
    const colorways = groupByColor(variants);
    for (const colorway of colorways) {
      const expectedOut =
        HM_EXPECTED.outOfStockByArticle[
          colorway.articleId as keyof typeof HM_EXPECTED.outOfStockByArticle
        ];
      expect(colorway.availableSizes).toHaveLength(HM_EXPECTED.sizeCount - expectedOut);
    }
  });

  it('normalises a string image field into a one-entry gallery', () => {
    // H&M publishes `image` as a bare string, not an array.
    const colorways = groupByColor(variants);
    for (const colorway of colorways) {
      expect(colorway.imageUrls).toHaveLength(1);
    }
  });

  it('gives every colourway a unique stable key', () => {
    const keys = groupByColor(variants).map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('filters out-of-stock across the whole product', () => {
    const colorways = groupByColor(variants);
    const total = colorways.reduce((sum, c) => sum + c.availableSizes.length, 0);
    expect(total).toBe(HM_EXPECTED.inStock);
  });
});

describe('article id derivation', () => {
  it('reads H&M product page URLs', () => {
    expect(articleIdFromUrl('https://www2.hm.com/en_us/productpage.1348295003.html')).toBe(
      '1348295003',
    );
  });

  it('splits H&M concatenated SKUs at the size code', () => {
    // 1348295003029 = article 1348295003 + size code 029.
    expect(articleIdFromSku('1348295003029')).toBe('1348295003');
    expect(articleIdFromSku('1348295002029')).toBe('1348295002');
  });

  it('reads Zara hyphenated SKUs', () => {
    expect(articleIdFromSku('550329804-422-2')).toBe('550329804');
  });

  it('prefers the offers URL over the SKU', () => {
    const variant = {
      sku: '9999999999029',
      offers: { url: 'https://www2.hm.com/en_us/productpage.1348295003.html' },
    };
    expect(articleIdOf(variant)).toBe('1348295003');
  });

  it('returns null rather than inventing an id', () => {
    expect(articleIdFromSku('M')).toBeNull();
    expect(articleIdFromSku(undefined)).toBeNull();
    expect(articleIdFromUrl('https://example.com/a/b')).toBeNull();
  });
});

describe('product from the corrected grouping', () => {
  it('selects one article, not a merge of two', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, {
      productUrl: HM_URL,
      retailer: 'hm',
    })!;

    expect(product.colorways).toHaveLength(HM_EXPECTED.colorwayCount);
    // First article in page order is Denim black, fully in stock.
    expect(product.selectedColorwayKey).toBe('1348295001::Denim black');
    expect(product.availableSizes).toHaveLength(HM_EXPECTED.sizeCount);
    expect(new Set(product.availableSizes).size).toBe(product.availableSizes.length);
  });

  it('still derives a chart from the numeric size labels', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, { productUrl: HM_URL })!;
    expect(product.sizeChart?.source).toBe('derived-from-size-label');
    expect(HM_SIZES).toHaveLength(HM_EXPECTED.sizeCount);
  });

  it('reads the group id from productGroupID, which is not an article id', () => {
    const product = productFromProductGroup(HM_JEANS_PRODUCT_GROUP, { productUrl: HM_URL })!;
    expect(product.id).toBe('1348295');
  });
});
