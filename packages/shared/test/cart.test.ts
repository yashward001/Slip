import { describe, expect, it } from 'vitest';
import { groupCartByRetailer, retailerCount, retailerLabel } from '../src/cart/grouping.js';
import type { CartItem, Product } from '../src/types/index.js';

/**
 * The cross-retailer cart.
 *
 * "One cart across every store" is the idea in this product most easily missed
 * from a flat list of garments, so the grouping that makes it legible is tested
 * rather than left as an incidental UI detail.
 */

function item(id: string, retailer: string, price: number | null, addedAt: string): CartItem {
  const product = {
    id,
    retailer,
    productUrl: `https://${retailer}.example/${id}`,
    title: `${retailer} item ${id}`,
    brand: retailer,
    price,
    currency: price === null ? null : 'USD',
    colorways: [],
    selectedColor: null,
    selectedColorwayKey: null,
    imageUrls: [],
    modelWornImageUrl: null,
    modelHeightCm: null,
    imageCandidates: [],
    availableSizes: ['M'],
    sizeChart: null,
  } satisfies Product;

  return {
    id,
    userId: 'user-1',
    product,
    selectedSize: 'M',
    fitEstimate: null,
    tryOnImageUrl: null,
    addedAt,
  };
}

describe('cross-retailer grouping', () => {
  const items = [
    item('z1', 'zara', 29.9, '2026-01-03T00:00:00.000Z'),
    item('h1', 'hm', 49.99, '2026-01-02T00:00:00.000Z'),
    item('z2', 'zara', 45.9, '2026-01-01T00:00:00.000Z'),
    item('s1', 'shein', 12.0, '2026-01-04T00:00:00.000Z'),
  ];

  it('groups items by retailer', () => {
    const groups = groupCartByRetailer(items);
    expect(groups.map((g) => g.retailer)).toEqual(['zara', 'hm', 'shein']);
  });

  it('puts the largest group first', () => {
    const groups = groupCartByRetailer(items);
    expect(groups[0]!.retailer).toBe('zara');
    expect(groups[0]!.items).toHaveLength(2);
  });

  it('breaks ties alphabetically so the order is stable across reloads', () => {
    // A cart that reshuffles itself every time it opens reads as broken.
    const tied = [item('a', 'zara', 1, 'x'), item('b', 'hm', 1, 'x')];
    expect(groupCartByRetailer(tied).map((g) => g.retailer)).toEqual(['hm', 'zara']);
    expect(groupCartByRetailer([...tied].reverse()).map((g) => g.retailer)).toEqual(['hm', 'zara']);
  });

  it('subtotals per retailer without floating-point noise', () => {
    const groups = groupCartByRetailer(items);
    const zara = groups.find((g) => g.retailer === 'zara')!;
    // 29.9 + 45.9 = 75.80000000000001 unrounded.
    expect(zara.subtotal).toBe(75.8);
    expect(zara.currency).toBe('USD');
  });

  it('reports a null subtotal rather than 0 when no price is known', () => {
    // Zero would read as free; null reads as unknown.
    const groups = groupCartByRetailer([item('x', 'zara', null, 'x')]);
    expect(groups[0]!.subtotal).toBeNull();
  });

  it('ignores unpriced items in a subtotal instead of poisoning it', () => {
    const mixed = [item('a', 'zara', 10, 'x'), item('b', 'zara', null, 'x')];
    expect(groupCartByRetailer(mixed)[0]!.subtotal).toBe(10);
  });

  it('counts distinct retailers — the headline number', () => {
    expect(retailerCount(items)).toBe(3);
    expect(retailerCount([])).toBe(0);
  });

  it('falls back to a generic bucket for tier-1-only extractions', () => {
    const groups = groupCartByRetailer([item('g', 'generic', 5, 'x')]);
    expect(groups[0]!.label).toBe('Other stores');
  });

  it('labels known retailers properly', () => {
    expect(retailerLabel('hm')).toBe('H&M');
    expect(retailerLabel('zara')).toBe('Zara');
    // An unknown slug still renders as something readable.
    expect(retailerLabel('uniqlo')).toBe('Uniqlo');
  });

  it('handles an empty cart without inventing groups', () => {
    expect(groupCartByRetailer([])).toEqual([]);
  });

  it('keeps every item — grouping must not drop anything', () => {
    const groups = groupCartByRetailer(items);
    const total = groups.reduce((sum, g) => sum + g.items.length, 0);
    expect(total).toBe(items.length);
  });
});
