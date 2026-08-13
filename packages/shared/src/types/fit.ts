import type { MeasurementUnit } from './product.js';

/**
 * The five-way verdict shown to the user.
 *
 * Ordered smallest → largest so a UI can map it to a slider position directly.
 */
export type FitVerdict = 'too_small' | 'snug' | 'good' | 'loose' | 'too_large';

/** Ordered verdicts, smallest to largest. Safe to index for slider UIs. */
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
 * One dimension's contribution to a fit verdict.
 *
 * `deltaCm` is garment minus body: positive means the garment has room,
 * negative means it is tighter than the body at that point. Everything is
 * normalised to centimetres before comparison regardless of the chart's
 * published unit — `chartUnit` is retained only so the UI can show the
 * user numbers in the units the retailer used.
 */
export interface MeasurementDelta {
  measurement: MeasurementKey;
  /** The user's derived measurement, cm. */
  bodyCm: number;
  /** The garment/chart measurement for this size, cm. */
  garmentCm: number;
  /** `garmentCm - bodyCm`. Negative = tight. */
  deltaCm: number;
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
   * 0–1. Driven by how many measurements the chart and body actually shared,
   * pose landmark visibility, and whether the chart's `basis` was known.
   * A confident 'good' and a coin-flip 'good' must be distinguishable in the UI.
   */
  confidence: number;
  perMeasurementDeltas: MeasurementDelta[];
  /** Short human-readable rationale, e.g. 'Shoulders 3cm tighter than your usual'. */
  rationale: string;
}
