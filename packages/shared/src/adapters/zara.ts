import type { RetailerAdapter } from './types.js';
import type { Product, SizeChart } from '../types/product.js';

/**
 * Zara.
 *
 * TODO(adapter): implement against saved fixtures of a real Zara PDP.
 * Zara renders client-side and reuses generic class names, so prefer the
 * embedded JSON-LD `Product` block over CSS selectors where one exists.
 */
export const zaraAdapter: RetailerAdapter = {
  id: 'zara',
  name: 'Zara',
  hostnames: ['zara.com'],

  matchesProductPage(_doc: Document): boolean {
    // TODO: e.g. presence of an add-to-cart control + a JSON-LD Product block.
    return false;
  },

  extractProduct(_doc: Document): Product | null {
    // TODO: title, price, currency, images (flat-lay first), size list.
    return null;
  },

  extractSizeChart(_doc: Document): SizeChart | null {
    // TODO: Zara's chart lives behind a "Size guide" modal — likely needs the
    // content script to open it before this runs, or a fetch of the measurements
    // endpoint the modal itself calls.
    return null;
  },
  extractModelWornImage(_doc: Document): string | null {
    // TODO: Zara's gallery mixes flat-lay and on-model shots with no reliable
    // marker distinguishing them. The product JSON block tags some images with
    // a 'model' kind — prefer that over guessing from the DOM order.
    return null;
  },
};
