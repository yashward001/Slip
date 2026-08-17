import { describe, expect, it } from 'vitest';
import { MAX_OUTFIT_ITEMS, planOutfit, type OutfitItem } from '../src/vto/outfit.js';
import { garmentCategoryForProduct } from '../src/vto/reference.js';
import type { GarmentCategory } from '../src/types/vto.js';

/**
 * Ordering is the whole correctness problem here.
 *
 * A multi-garment try-on is a chain of single-garment renders, so the sequence
 * *is* the layering. Getting it wrong does not fail — it produces a plausible
 * image of the wrong thing, having spent a credit per garment to do it.
 */

const item = (id: string, garmentCategory: GarmentCategory): OutfitItem => ({
  id,
  garmentCategory,
  garmentImageUrl: `https://example.test/${id}.jpg`,
});

const order = (plan: ReturnType<typeof planOutfit>) =>
  plan.ok ? plan.ordered.map((i) => i.id) : `REJECTED: ${plan.reason}`;

describe('planOutfit — layering', () => {
  it('renders the shirt before the blazer, whatever order they were picked', () => {
    // The case the feature exists for: H&M shirt + Zara blazer.
    expect(order(planOutfit([item('blazer', 'outerwear'), item('shirt', 'upper_body')]))).toEqual([
      'shirt',
      'blazer',
    ]);
    // Selection order must not change the outcome.
    expect(order(planOutfit([item('shirt', 'upper_body'), item('blazer', 'outerwear')]))).toEqual([
      'shirt',
      'blazer',
    ]);
  });

  it('dresses from the inside out across a full outfit', () => {
    const plan = planOutfit([
      item('shoes', 'shoes'),
      item('coat', 'outerwear'),
      item('trousers', 'lower_body'),
      item('tee', 'upper_body'),
    ]);
    expect(order(plan)).toEqual(['trousers', 'tee', 'coat', 'shoes']);
  });

  it('passes a single item straight through', () => {
    expect(order(planOutfit([item('tee', 'upper_body')]))).toEqual(['tee']);
    // Even categories that cannot be layered are fine on their own.
    expect(order(planOutfit([item('dress', 'full_body')]))).toEqual(['dress']);
  });
});

describe('planOutfit — what it refuses, and why', () => {
  it('refuses two garments of the same category', () => {
    // The second render would overwrite the first: a wasted credit and an
    // image that shows one shirt where the user asked for two.
    const plan = planOutfit([item('tee', 'upper_body'), item('shirt', 'upper_body')]);
    expect(plan.ok).toBe(false);
    expect(plan.ok === false && plan.reason).toMatch(/tops/);
  });

  it('refuses to combine a full outfit with anything', () => {
    const plan = planOutfit([item('dress', 'full_body'), item('coat', 'outerwear')]);
    expect(plan.ok).toBe(false);
    expect(plan.ok === false && plan.reason).toMatch(/full outfits/);
  });

  /**
   * `auto` means the category was never established. Chaining an unknown
   * garment would produce a confidently wrong image rather than a failure,
   * which is the outcome this codebase consistently refuses.
   */
  it('refuses uncategorised items in a combination', () => {
    const plan = planOutfit([item('mystery', 'auto'), item('jeans', 'lower_body')]);
    expect(plan.ok).toBe(false);
    expect(plan.ok === false && plan.reason).toMatch(/uncategorised/);
  });

  it('refuses an empty selection', () => {
    expect(planOutfit([]).ok).toBe(false);
  });

  it('caps the chain, because every link costs a credit and a round trip', () => {
    const tooMany = [
      item('a', 'lower_body'),
      item('b', 'upper_body'),
      item('c', 'outerwear'),
      item('d', 'shoes'),
      item('e', 'upper_body'),
    ];
    expect(tooMany.length).toBeGreaterThan(MAX_OUTFIT_ITEMS);
    expect(planOutfit(tooMany).ok).toBe(false);
  });
});

describe('garmentCategoryForProduct — the title settles what no chart states', () => {
  /**
   * The case that would otherwise have blocked the feature's headline use.
   *
   * Zara publishes no measure guide for its suit blazer, so the category came
   * back `auto` — which the planner refuses. Combining an H&M shirt with a
   * Zara blazer, the exact thing this was built for, was rejected as
   * uncategorised.
   */
  it('reads outerwear off the title when the retailer publishes no chart', () => {
    expect(
      garmentCategoryForProduct({ title: 'COMFORT SUIT BLAZER', sizeChart: null }),
    ).toBe('outerwear');
  });

  it('prefers a real chart over the title', () => {
    expect(
      garmentCategoryForProduct({
        title: 'Something ambiguous',
        sizeChart: { garmentType: 'bottom' },
      }),
    ).toBe('lower_body');
  });

  it('still says auto when neither source knows', () => {
    expect(garmentCategoryForProduct({ title: 'Item 4456/999', sizeChart: null })).toBe('auto');
  });

  it('lets a shirt and a blazer be planned together', () => {
    const plan = planOutfit([
      {
        id: 'blazer',
        garmentImageUrl: 'https://example.test/b.jpg',
        garmentCategory: garmentCategoryForProduct({ title: 'COMFORT SUIT BLAZER' }),
      },
      {
        id: 'shirt',
        garmentImageUrl: 'https://example.test/s.jpg',
        garmentCategory: garmentCategoryForProduct({ title: 'Relaxed Fit Shirt' }),
      },
    ]);
    expect(plan.ok).toBe(true);
    expect(plan.ok && plan.ordered.map((i) => i.id)).toEqual(['shirt', 'blazer']);
  });
});
