import type { ImageCandidate, Product, SizeChart } from '../types/product.js';

/**
 * A retailer adapter.
 *
 * ## Adapters no longer own extraction
 *
 * Tier 1 — the generic JSON-LD extractor — produces the `Product`. Adapters
 * exist only to fill what JSON-LD omits, which in practice is the size chart.
 * That inversion is deliberate: it means a new retailer costs a hostname entry
 * rather than a scraper, and an unsupported retailer still works.
 *
 * Every method here is optional. A registry entry with nothing but `hostnames`
 * is legitimate and useful — it declares the host permission and lets tier 1
 * run, which is exactly Shein's status.
 */
export interface RetailerAdapter {
  /** Stable slug, mirrored into `Product.retailer`. */
  id: string;
  /** Human-readable name for UI. */
  name: string;
  /**
   * Hostnames this adapter claims, without protocol or leading `www.`.
   * The registry also matches subdomains, so 'zara.com' covers 'www.zara.com'.
   * These generate the MV3 manifest's content-script matches.
   */
  hostnames: string[];

  /**
   * Retailer-specific product-page check.
   *
   * Optional because the generic check — "publishes a ProductGroup with
   * variants" — is usually sufficient and is applied anyway. Implement this
   * only to *narrow* a site where the generic check produces false positives.
   */
  matchesProductPage?(doc: Document): boolean;

  /**
   * Tier 2, synchronous: read a chart already present in the DOM or in a page
   * global. Returning `null` is normal and routes to `fetchSizeChart`, then to
   * the LLM fallback.
   */
  extractSizeChart?(doc: Document): SizeChart | null;

  /**
   * Tier 2, asynchronous: fetch a chart the page loads separately.
   *
   * Exists because Zara serves real per-size garment measurements from a REST
   * endpoint that `extractSizeChart`'s synchronous, DOM-only signature cannot
   * reach. Runs in the content script so the request is same-origin and
   * carries the user's own session — the backend has neither.
   *
   * No Slip credential is ever involved here; this calls the retailer's own
   * endpoint from the retailer's own page.
   */
  fetchSizeChart?(context: AdapterContext): Promise<SizeChart | null>;

  /**
   * Refine the generic image ranking with retailer-specific knowledge.
   *
   * The generic ranker uses URL tokens and position. A retailer that exposes
   * explicit image-type metadata should use it here instead — this decides
   * whether lower-body try-on is possible, so real signal beats heuristics.
   */
  rankImages?(candidates: ImageCandidate[], doc: Document): ImageCandidate[];

  /** Which colourway the page currently has selected, if it exposes that. */
  selectedColor?(doc: Document): string | null;
}

/** What a tier-2 adapter method gets to work with. */
export interface AdapterContext {
  doc: Document;
  /** Full page URL, including query params — some ids live there. */
  url: string;
  /** The tier-1 product, already extracted. */
  product: Product;
}
