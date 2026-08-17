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
  /**
   * Stable identity for this colourway: `{articleId}::{color}`.
   *
   * Colour name alone is not unique — H&M reuses one name across two
   * articles — so selection is keyed on this rather than on `color`.
   */
  key: string;
  /**
   * The grouping key: the retailer's article id for this specific product.
   *
   * NOT the colour name. H&M ships two distinct articles under one colour
   * name — 1348295002 and 1348295003 are both "Dark denim blue", with
   * different images and different product URLs. Grouping by name merges them
   * into one colourway with duplicate sizes and an arbitrary winner for the
   * garment image, which is the image handed to the VTO API. Silently wrong
   * try-ons. Null only when the page exposes no article id at all.
   */
  articleId: string | null;
  /** Colour name as the retailer writes it. Display label only — see above. */
  color: string;
  /** Retailer's id for this colour, when one is exposed. */
  colorId: string | null;
  /** Canonical product URL for this specific article. */
  productUrl: string | null;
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
  /** Display name of the selected colourway. May be shared by two colourways. */
  selectedColor: string | null;
  /** Unambiguous identity of the selected colourway. See `Colorway.key`. */
  selectedColorwayKey: string | null;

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
  /**
   * The height of the model in the product photos, when the page states it.
   *
   * Retailers print "Model height: 189 cm" precisely because a garment's drape
   * depends on who is wearing it — comparing it against the user's own height
   * turns the product photo into a calibrated reference instead of an
   * aspiration. Null when the page does not say.
   */
  modelHeightCm: number | null;
  /** Ranked image candidates for the selected colourway. */
  imageCandidates: ImageCandidate[];

  /** Size labels exactly as the retailer writes them — 'M', 'EU 38', '31x32'. */
  availableSizes: string[];
  /** Null when the page has no size chart, or we could not parse one. */
  sizeChart: SizeChart | null;
}

/**
 * The vocabularies below are `const` arrays with the types derived from them,
 * rather than bare unions.
 *
 * A bare union can only be re-typed by hand at every runtime boundary, and the
 * backend's Zod schemas are exactly that boundary. `source` drifted: the union
 * grew a fourth member, the /fit schema kept listing three, and every size
 * chart built from size labels was rejected with "Invalid option: expected one
 * of adapter|llm-fallback|user-provided" — a message that names the schema and
 * says nothing about which value arrived or where it came from.
 *
 * Exporting the arrays lets the schemas be built from them, so adding a member
 * cannot leave a validator behind.
 */

/** Garment category. Drives which measurements matter to the fit engine. */
export const GARMENT_TYPES = ['top', 'bottom', 'dress', 'outerwear', 'unknown'] as const;
export type GarmentType = (typeof GARMENT_TYPES)[number];

/** Unit the retailer publishes its size chart in. */
export const MEASUREMENT_UNITS = ['cm', 'in'] as const;
export type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number];

/** How confidently we know whether a chart measures bodies or flat garments. */
export const SIZE_CHART_BASES = ['body', 'garment', 'unknown'] as const;
export type SizeChartBasis = (typeof SIZE_CHART_BASES)[number];

/** Where a size chart came from. Feeds the confidence penalty and caveats. */
export const SIZE_CHART_SOURCES = [
  'adapter',
  'llm-fallback',
  'user-provided',
  'derived-from-size-label',
] as const;
export type SizeChartSource = (typeof SIZE_CHART_SOURCES)[number];

/**
 * An inclusive interval, in centimetres.
 *
 * H&M publishes body measurements as ranges (`"73-75"`), and the interval is
 * information rather than imprecision: a body inside it fits on any reading,
 * a body at its edge does not. See `fit/estimate.ts`.
 */
export interface MeasurementRange {
  min: number;
  max: number;
}

/** A published measurement: a single value, or an interval. */
export type MeasurementValue = number | MeasurementRange;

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
  chest?: MeasurementValue;
  waist?: MeasurementValue;
  hip?: MeasurementValue;
  shoulder?: MeasurementValue;
  length?: MeasurementValue;
  inseam?: MeasurementValue;
  sleeve?: MeasurementValue;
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
  basis: SizeChartBasis;
  /** How we obtained this chart — useful for debugging bad estimates. */
  source: SizeChartSource;
  /** Retailer slug the chart came from, for per-brand ease overrides. */
  retailerId?: string;
}
