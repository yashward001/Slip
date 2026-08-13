/**
 * A garment scraped from a retailer product page.
 *
 * Produced by a `RetailerAdapter` in the content script, sent to the backend,
 * and persisted as the `product` snapshot on a `CartItem`. It is a snapshot on
 * purpose: retailers change prices and pull listings, and the universal cart
 * should still be able to render what the user saw when they saved it.
 */
export interface Product {
  /** Retailer's own product id when we can scrape one, else a hash of the URL. */
  id: string;
  /** Retailer slug matching `RetailerAdapter.id` — e.g. 'zara', 'hm', 'shein'. */
  retailer: string;
  /** Canonical product URL, query params stripped. */
  productUrl: string;
  title: string;
  brand: string | null;
  /** Numeric price in minor units is deliberately avoided — retailers format wildly. */
  price: number | null;
  /** ISO 4217, e.g. 'USD'. Null when the page gave us no reliable signal. */
  currency: string | null;
  /**
   * Product imagery, best-first. The first entry is what we hand to the VTO
   * API as the garment image, so adapters should order these deliberately:
   * a flat-lay or straight-on model shot works far better than a detail crop.
   */
  imageUrls: string[];
  /**
   * A shot of the garment worn by a model, when the page has one.
   *
   * Load-bearing for lower-body try-on: the VTO reference spec accepts only
   * actual worn outfits for `lower_body`, not flat product shots. Our target
   * retailers mostly serve flat shots for bottoms, so an adapter finding a
   * worn image here is what makes lower-body try-on possible at all.
   * Null when the page offers none.
   */
  modelWornImageUrl: string | null;
  /** Size labels exactly as the retailer writes them — 'M', 'EU 38', '31x32'. */
  availableSizes: string[];
  /** Null when the page has no size chart, or we could not parse one. */
  sizeChart: SizeChart | null;
}

/** Garment category. Drives which measurements matter to the fit engine. */
export type GarmentType = 'top' | 'bottom' | 'dress' | 'outerwear' | 'unknown';

/** Unit the retailer publishes its size chart in. */
export type MeasurementUnit = 'cm' | 'in';

/**
 * Body measurements for a single size row of a retailer's chart.
 *
 * Every field is optional because charts are wildly inconsistent — a t-shirt
 * chart may publish only chest and length, a jeans chart only waist and inseam.
 * The fit engine scores on whatever overlap exists between this and the user's
 * derived measurements, and reports lower confidence when the overlap is thin.
 */
export interface SizeMeasurements {
  chest?: number;
  waist?: number;
  hip?: number;
  shoulder?: number;
  length?: number;
  inseam?: number;
  sleeve?: number;
}

/**
 * A retailer's size chart, normalised.
 *
 * `measurements` is keyed by the size label as it appears in
 * `Product.availableSizes`, so the two can be joined directly.
 */
export interface SizeChart {
  garmentType: GarmentType;
  unit: MeasurementUnit;
  measurements: Record<string, SizeMeasurements>;
  /**
   * Whether the chart describes the *body* the garment is meant to fit
   * ('body') or the *garment laid flat* ('garment'). This flips the sign of
   * the ease calculation, so getting it wrong inverts every verdict.
   * Adapters should set 'unknown' rather than guess.
   */
  basis: 'body' | 'garment' | 'unknown';
  /** How we obtained this chart — useful for debugging bad estimates. */
  source: 'adapter' | 'llm-fallback' | 'user-provided';
}
