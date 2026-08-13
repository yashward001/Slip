import type { CartItem } from '../types/cart.js';

/**
 * Grouping the universal cart by retailer.
 *
 * "One cart across every store" is the single idea in this product most likely
 * to be missed by someone looking at a screenshot — a flat list of garments
 * looks like any other wishlist. Grouping by retailer is what makes the
 * cross-retailer span legible at a glance, so it lives in shared code and is
 * tested rather than being an incidental UI detail.
 */

export interface RetailerGroup {
  /** `RetailerAdapter.id`, or 'generic' for a tier-1-only extraction. */
  retailer: string;
  /** Human-readable name for display. */
  label: string;
  items: CartItem[];
  /** Sum of item prices where known. Null when no item in the group has one. */
  subtotal: number | null;
  currency: string | null;
}

/** Display names for the retailers we know. */
const RETAILER_LABELS: Record<string, string> = {
  zara: 'Zara',
  hm: 'H&M',
  shein: 'Shein',
  generic: 'Other stores',
};

export function retailerLabel(retailer: string): string {
  return RETAILER_LABELS[retailer] ?? retailer.charAt(0).toUpperCase() + retailer.slice(1);
}

/**
 * Group cart items by retailer, largest group first.
 *
 * Ties break alphabetically so the order is stable across reloads — a cart
 * that reshuffles itself on every open reads as broken.
 */
export function groupCartByRetailer(items: CartItem[]): RetailerGroup[] {
  const byRetailer = new Map<string, CartItem[]>();

  for (const item of items) {
    const retailer = item.product.retailer || 'generic';
    const existing = byRetailer.get(retailer);
    if (existing) existing.push(item);
    else byRetailer.set(retailer, [item]);
  }

  const groups: RetailerGroup[] = [];

  for (const [retailer, groupItems] of byRetailer) {
    const priced = groupItems.filter((item) => item.product.price != null);
    const subtotal = priced.length
      ? priced.reduce((sum, item) => sum + (item.product.price ?? 0), 0)
      : null;

    groups.push({
      retailer,
      label: retailerLabel(retailer),
      items: groupItems,
      // Rounded because floating-point addition of prices produces things like
      // 149.97000000000003, which looks like a bug in a total.
      subtotal: subtotal === null ? null : Math.round(subtotal * 100) / 100,
      currency: priced[0]?.product.currency ?? null,
    });
  }

  return groups.sort(
    (a, b) => b.items.length - a.items.length || a.retailer.localeCompare(b.retailer),
  );
}

/** How many distinct retailers the cart spans. The headline number. */
export function retailerCount(items: CartItem[]): number {
  return new Set(items.map((item) => item.product.retailer || 'generic')).size;
}
