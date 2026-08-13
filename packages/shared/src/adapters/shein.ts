import type { RetailerAdapter } from './types.js';

/**
 * Shein — registry entry only, deliberately no scraper.
 *
 * Shein serves an anti-bot CAPTCHA to automated navigation, so its markup has
 * not been mapped and no bypass was attempted. Writing selectors against
 * markup nobody has seen would produce a scraper that looks finished and
 * silently returns nothing.
 *
 * This is a markup-knowledge gap, not a product one. A content script runs
 * inside the user's own session on a page they opened themselves, which is not
 * bot traffic — so Shein works fine in the extension. It just gets tier 1 and
 * tier 3 like any other site.
 *
 * The entry exists rather than being deleted because `hostnames` is what
 * generates the MV3 content-script matches and host permissions. Removing the
 * file would leave Slip *unable* to run on Shein at all, which is strictly
 * worse than running generically. Extraction is entirely tier 1's job here.
 *
 * TODO(shein): once a product page's markup is captured by hand, add
 * `extractSizeChart` — Shein publishes an unusually detailed per-item
 * measurement table (`basis: 'garment'`), which makes it valuable for fit
 * despite being the hardest of the three to read.
 */
export const sheinAdapter: RetailerAdapter = {
  id: 'shein',
  name: 'Shein',
  hostnames: ['shein.com', 'us.shein.com'],
};
