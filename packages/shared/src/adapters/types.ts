import type { Product, SizeChart } from '../types/product.js';

/**
 * A per-retailer DOM scraper.
 *
 * Adapters run inside the extension's content script, in the retailer's page
 * context. They are pure functions of a `Document` — no network, no chrome.*
 * APIs, no state — so they can be unit-tested against saved HTML fixtures and
 * reused verbatim on the backend with a parsed document.
 */
export interface RetailerAdapter {
  /** Stable slug, mirrored into `Product.retailer`. */
  id: string;
  /** Human-readable name for UI. */
  name: string;
  /**
   * Hostnames this adapter claims, without protocol or leading `www.`.
   * The registry also matches subdomains, so 'zara.com' covers 'www.zara.com'.
   */
  hostnames: string[];

  /**
   * Cheap check for whether `doc` is a product detail page as opposed to a
   * listing, cart, or editorial page. Must not throw and must not be expensive —
   * it runs on every navigation.
   */
  matchesProductPage(doc: Document): boolean;

  /**
   * Scrape the garment. Return `null` when the page turns out not to be a
   * usable product page after all, rather than returning a half-filled Product.
   */
  extractProduct(doc: Document): Product | null;

  /**
   * Scrape the size chart. Returning `null` is normal and expected — many
   * product pages load the chart lazily behind a modal. A null here is what
   * routes the page to the `/parse-size-chart` LLM fallback.
   */
  extractSizeChart(doc: Document): SizeChart | null;

  /**
   * Find a photo of the garment being worn by a model, if the page has one.
   *
   * Not cosmetic. The VTO spec accepts only worn outfits for `lower_body` and
   * `full_body` — a flat product shot is rejected. Our target retailers mostly
   * publish flat shots for bottoms, so whether this returns a URL decides
   * whether lower-body try-on is possible on a given page at all.
   *
   * Return `null` when the page has only flat product photography; the caller
   * degrades gracefully via `resolveGarmentReference`.
   */
  extractModelWornImage(doc: Document): string | null;
}
