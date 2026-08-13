import type { RetailerAdapter } from './types.js';
import type { Product, SizeChart } from '../types/product.js';

/**
 * Shein.
 *
 * TODO(adapter): implement against saved fixtures of a real Shein PDP.
 * Shein is the most valuable of the three for fit estimation — its sizing is
 * notoriously inconsistent between items — and the most hostile to scrape.
 * It does publish an unusually detailed per-item measurement table, which maps
 * well onto `SizeChart` with `basis: 'garment'`.
 */
export const sheinAdapter: RetailerAdapter = {
  id: 'shein',
  name: 'Shein',
  hostnames: ['shein.com', 'us.shein.com'],

  matchesProductPage(_doc: Document): boolean {
    // TODO
    return false;
  },

  extractProduct(_doc: Document): Product | null {
    // TODO
    return null;
  },

  extractSizeChart(_doc: Document): SizeChart | null {
    // TODO: per-item measurement table, usually cm with an in/cm toggle.
    // Read the active unit off the toggle rather than assuming cm.
    return null;
  },
  extractModelWornImage(_doc: Document): string | null {
    // TODO: Shein reliably has on-model shots, which makes it the best of the
    // three for lower-body try-on despite being the hardest to scrape.
    return null;
  },
};
