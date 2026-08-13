import type { RetailerAdapter } from './types.js';
import type { Product, SizeChart } from '../types/product.js';

/**
 * H&M.
 *
 * TODO(adapter): implement against saved fixtures of a real H&M PDP.
 * H&M ships a fairly complete JSON-LD Product block plus a `productArticleDetails`
 * script global on many locales — check both before writing CSS selectors.
 * Note that H&M's size charts are per-region; capture which region the page is on.
 */
export const hmAdapter: RetailerAdapter = {
  id: 'hm',
  name: 'H&M',
  hostnames: ['hm.com', 'www2.hm.com'],

  matchesProductPage(_doc: Document): boolean {
    // TODO
    return false;
  },

  extractProduct(_doc: Document): Product | null {
    // TODO
    return null;
  },

  extractSizeChart(_doc: Document): SizeChart | null {
    // TODO: H&M publishes both a body chart and a garment chart on some pages.
    // Set `basis` correctly — guessing here silently inverts every fit verdict.
    return null;
  },
  extractModelWornImage(_doc: Document): string | null {
    // TODO: H&M's JSON-LD image array is usually [on-model, ...detail shots],
    // and `productArticleDetails` marks image types explicitly on some locales.
    return null;
  },
};
