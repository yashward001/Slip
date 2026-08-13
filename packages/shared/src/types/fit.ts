import type { MeasurementUnit } from './product.js';

/**
 * The five-way verdict shown to the user.
 *
 * Ordered smallest → largest so a UI can map it to a slider position directly.
 */
export type FitVerdict = 'too_small' | 'snug' | 'good' | 'loose' | 'too_large';

/** Ordered verdicts, smallest to largest. Index is meaningful — see `estimateFit`. */
export const FIT_VERDICTS = [
  'too_small',
  'snug',
  'good',
  'loose',
  'too_large',
] as const satisfies readonly FitVerdict[];

/** Which body dimension a delta refers to. */
export type MeasurementKey =
  'chest' | 'waist' | 'hip' | 'shoulder' | 'length' | 'inseam' | 'sleeve';

/**
 * Something the user should know about how much to trust this estimate.
 *
 * Surfaced in the UI rather than folded silently into the confidence number.
 * `basis_unknown` is the one that matters most: it means we guessed whether
 * the retailer's chart measures bodies or flat garments, and that guess can
 * invert the verdict rather than merely blur it.
 */
export type FitCaveat =
  | 'basis_unknown'
  | 'garment_type_unknown'
  | 'chart_from_llm_fallback'
  | 'few_comparable_measurements'
  | 'relies_on_estimated_circumference'
  /** The retailer's published range straddles two verdicts for this body. */
  | 'size_range_spans_verdicts';

/**
 * One dimension's contribution to a fit verdict.
 *
 * `deltaCm` is garment minus body: positive means the garment has room,
 * negative means it is tighter than the body at that point. Everything is
 * normalised to centimetres before comparison regardless of the chart's
 * published unit — `chartUnit` is retained only so the UI can show the user
 * numbers in the units the retailer used.
 */
export interface MeasurementDelta {
  measurement: MeasurementKey;
  /** The user's derived measurement, cm. */
  bodyCm: number;
  /**
   * The garment measurement for this size, cm. For a `basis: 'body'` chart
   * this is the chart value plus the garment type's design ease, so that a
   * single ease table works across both chart conventions.
   */
  garmentCm: number;
  /** `garmentCm - bodyCm`. Negative = tight. */
  deltaCm: number;
  /**
   * Present when the retailer published an interval rather than a scalar.
   * Both bounds are scored; `verdict` reflects the tighter reading.
   */
  garmentRangeCm?: { min: number; max: number };
  /** This dimension's verdict in isolation, before reduction. */
  verdict: FitVerdict;
  /** Unit the retailer originally published, for display only. */
  chartUnit: MeasurementUnit;
}

/**
 * The output of the fit engine for one (body, size) pair.
 */
export interface FitEstimate {
  /** Size label, matching `Product.availableSizes`. */
  size: string;
  verdict: FitVerdict;
  /**
   * 0–1. Driven by how many measurements the chart and body shared, whether
   * the chart's basis was known, where the chart came from, and whether the
   * verdict leans on an estimated circumference. A confident 'good' and a
   * coin-flip 'good' must be distinguishable in the UI.
   */
  confidence: number;
  perMeasurementDeltas: MeasurementDelta[];
  /** Non-empty when the estimate rests on an assumption worth stating. */
  caveats: FitCaveat[];
  /** Short human-readable rationale naming the dimension that drove the verdict. */
  rationale: string;
}
