/**
 * A garment image with a judgement about what it shows.
 *
 * Load-bearing rather than cosmetic: the VTO spec accepts only worn outfits
 * for `lower_body` and `full_body`, so whether an image shows a model or a
 * flat lay decides whether a try-on can run at all. Exposing `confidence`
 * instead of a bare URL lets the caller warn *before* spending a credit.
 */
export interface ImageCandidate {
  url: string;
  /** 0–1 that this shows the garment worn by a person. */
  confidence: number;
  /** Which signal produced the score. Diagnostic, and useful for tuning. */
  reason: string;
}

/**
 * One colour of a product.
 *
 * schema.org models retailer pages as a `ProductGroup` whose `hasVariant`
 * entries vary by colour *and* size, but images attach to the colour, not the
 * size. So a colourway — not a variant — is the unit that matters for try-on.
 */
export interface Colorway {
  /** Colour name exactly as the retailer writes it. */
  color: string;
  /** Retailer's id for this colour, when one is exposed. */
  colorId: string | null;
  /** Images for this colour, best-first. */
  imageUrls: string[];
  /** Ranked by how likely each is to show the garment worn. */
  imageCandidates: ImageCandidate[];
  /** In-stock sizes for this colour. */
  availableSizes: string[];
  price: number | null;
  currency: string | null;
}

/**
 * A garment scraped from a retailer product page.
 *
 * Produced by the tier-1 JSON-LD extractor (optionally enriched by a retailer
 * adapter), sent to the backend, and persisted as the `product` snapshot on a
 * `CartItem`. It is a snapshot on purpose: retailers change prices and pull
 * listings, and the universal cart should still render what the user saw.
 *
 * The flat `imageUrls` / `availableSizes` / `modelWornImageUrl` fields are
 * always resolved for `selectedColor`. Callers that don't care about colour
 * can ignore `colorways` entirely and still behave correctly.
 */
export interface Product {
  /** Retailer's own product id when we can scrape one, else a hash of the URL. */
  id: string;
  /** Retailer slug matching `RetailerAdapter.id`, or 'generic' for tier-1-only. */
  retailer: string;
  /** Canonical product URL, query params stripped. */
  productUrl: string;
  title: string;
  brand: string | null;
  /** Price for the selected colourway. */
  price: number | null;
  /** ISO 4217, e.g. 'USD'. Null when the page gave us no reliable signal. */
  currency: string | null;

  /** Every colour the page offers. May be a single entry. */
  colorways: Colorway[];
  /** Which colourway the flat fields below describe. Null if none were found. */
  selectedColor: string | null;

  /**
   * Images for the selected colourway, best-first. The first entry is what we
   * hand to the VTO API as the garment image.
   */
  imageUrls: string[];
  /**
   * Best model-worn candidate for the selected colourway, or null if the page
   * offers only flat product photography. See `resolveGarmentReference`.
   */
  modelWornImageUrl: string | null;
  /** Ranked image candidates for the selected colourway. */
  imageCandidates: ImageCandidate[];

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
 *
 * Girth values (chest, waist, hip) are always **circumferences**. Retailers
 * that publish flat half-measures are doubled at parse time so one convention
 * holds across every source — see the Zara adapter.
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
   *
   * Never infer this from the numbers. Zara states it structurally — see the
   * adapter — and adapters that cannot determine it must emit 'unknown'.
   */
  basis: 'body' | 'garment' | 'unknown';
  /** How we obtained this chart — useful for debugging bad estimates. */
  source: 'adapter' | 'llm-fallback' | 'user-provided' | 'derived-from-size-label';
}
