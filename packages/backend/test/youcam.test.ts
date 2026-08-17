import { describe, expect, it } from 'vitest';
import { GARMENT_CATEGORIES } from '@slip/shared';
import { vendorCategory } from '../src/services/youcam.js';

/**
 * The vendor's vocabulary is not ours.
 *
 * A two-garment chain rendered the shirt and then failed on the blazer with
 * "garment_category is not one of the accepted values" — the same request
 * shape that had just succeeded, differing only in this field. `outerwear` is
 * a category Slip needs for layering order and the task endpoint refuses.
 */
describe('vendorCategory', () => {
  it('translates outerwear, which the task endpoint rejects', () => {
    expect(vendorCategory('outerwear')).toBe('upper_body');
  });

  it('passes every other category through untouched', () => {
    for (const category of GARMENT_CATEGORIES) {
      if (category === 'outerwear') continue;
      expect(vendorCategory(category)).toBe(category);
    }
  });

  /**
   * Nothing may reach the vendor that it has not accepted before. A category
   * added to the shared type without a decision here would otherwise fail at
   * the API, after a credit has been committed.
   */
  it('only ever emits values the endpoint is known to accept', () => {
    const accepted = new Set(['full_body', 'upper_body', 'lower_body', 'shoes', 'auto']);
    for (const category of GARMENT_CATEGORIES) {
      expect(accepted).toContain(vendorCategory(category));
    }
  });
});
