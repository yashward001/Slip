import type { GarmentType, MeasurementKey } from '../types/index.js';

/**
 * Tuning constants for the fit engine.
 *
 * Everything the fit math treats as a magic number lives here, named and
 * sourced, because these are the values that get tuned against real garments.
 * Two groups:
 *
 *   1. ANTHROPOMETRIC — how we get from pose landmarks to body measurements.
 *      These approximate things a single photo cannot observe directly.
 *   2. EASE — how much room a garment needs over the body to read as a given
 *      fit. These are per garment type, with optional per-retailer overrides.
 *
 * Every value here is an estimate. Where a constant materially drives the
 * verdict, the estimate's weakness is reflected in `FitEstimate.confidence`
 * rather than hidden.
 */

// ---------------------------------------------------------------------------
// Anthropometric approximation
// ---------------------------------------------------------------------------

/**
 * MediaPipe emits no crown landmark — the highest reliable point is the nose.
 * We estimate the crown by extending upward from the nose by a multiple of the
 * nose→shoulder-midpoint span, which brackets the neck and lower skull.
 *
 * Tuned against adult standing proportions. Under-estimating the crown inflates
 * the scale factor and makes every measurement read large, so this is one of
 * the more sensitive constants in the file.
 */
export const CROWN_ABOVE_NOSE_RATIO = 1.05;

/**
 * Body cross-sections are ellipses, not circles. MediaPipe's `z` is too noisy
 * to measure depth directly, so depth is estimated as a fraction of the width
 * we *can* measure. Values are typical adult front-to-back : side-to-side ratios.
 */
export const DEPTH_TO_WIDTH_RATIO: Record<'chest' | 'waist' | 'hip', number> = {
  chest: 0.72,
  waist: 0.75,
  hip: 0.78,
};

/**
 * Landmark spans are joint-to-joint and sit inside the body's silhouette —
 * the hip landmarks mark the hip *joints*, not the widest point of the hips.
 * These scale a landmark span up to the corresponding surface width.
 */
export const LANDMARK_TO_SURFACE_WIDTH: Record<'chest' | 'waist' | 'hip', number> = {
  /** Shoulder landmark span → chest width at the fullest point. */
  chest: 0.92,
  /** Interpolated shoulder/hip span → natural waist width. */
  waist: 0.86,
  /** Hip joint span → widest hip width. */
  hip: 1.18,
};

/**
 * The natural waist sits between the shoulder and hip lines. 0 = shoulder line,
 * 1 = hip line. Used to interpolate a waist position MediaPipe does not mark.
 */
export const WAIST_INTERPOLATION_FACTOR = 0.62;

/** A landmark below this MediaPipe visibility score is not trusted. */
export const MIN_LANDMARK_VISIBILITY = 0.5;

/** Plausible human height range, cm. Outside this we refuse to scale. */
export const MIN_HEIGHT_CM = 50;
export const MAX_HEIGHT_CM = 260;

// ---------------------------------------------------------------------------
// Ease allowances
// ---------------------------------------------------------------------------

/**
 * Ease is garment measurement minus body measurement, in centimetres.
 *
 * `ideal` is the ease at which a garment reads as intended. `min` is the point
 * below which it reads tight, `max` the point above which it reads oversized.
 * Outside [`tooSmall`, `tooLarge`] the size is simply wrong.
 *
 * Note these are *design* ease for a garment cut to fit a body of the charted
 * size. They apply after `SizeChart.basis` normalisation — see `estimate.ts`.
 */
export interface EaseBand {
  tooSmall: number;
  min: number;
  ideal: number;
  max: number;
  tooLarge: number;
}

type EaseTable = Partial<Record<MeasurementKey, EaseBand>>;

/**
 * Per-garment-type ease, cm.
 *
 * Outerwear carries the most ease because it is worn over other layers;
 * bottoms carry the least at the waist because a waistband has no give.
 */
export const EASE_BY_GARMENT_TYPE: Record<GarmentType, EaseTable> = {
  top: {
    chest: { tooSmall: -2, min: 2, ideal: 8, max: 16, tooLarge: 24 },
    waist: { tooSmall: -4, min: 0, ideal: 8, max: 18, tooLarge: 28 },
    shoulder: { tooSmall: -1.5, min: -0.5, ideal: 1, max: 3, tooLarge: 5 },
    sleeve: { tooSmall: -4, min: -2, ideal: 0, max: 3, tooLarge: 6 },
  },
  bottom: {
    // A waistband does not stretch — negative ease here is a hard fail.
    waist: { tooSmall: -3, min: -1, ideal: 2, max: 5, tooLarge: 9 },
    hip: { tooSmall: -2, min: 1, ideal: 5, max: 11, tooLarge: 18 },
    inseam: { tooSmall: -5, min: -2, ideal: 0, max: 3, tooLarge: 7 },
  },
  dress: {
    chest: { tooSmall: -2, min: 1, ideal: 6, max: 14, tooLarge: 22 },
    waist: { tooSmall: -3, min: 0, ideal: 5, max: 14, tooLarge: 24 },
    hip: { tooSmall: -2, min: 1, ideal: 6, max: 14, tooLarge: 22 },
    shoulder: { tooSmall: -1.5, min: -0.5, ideal: 1, max: 3, tooLarge: 5 },
  },
  outerwear: {
    // Worn over layers, so the whole band shifts positive.
    chest: { tooSmall: 2, min: 6, ideal: 14, max: 24, tooLarge: 34 },
    waist: { tooSmall: 0, min: 4, ideal: 12, max: 24, tooLarge: 36 },
    shoulder: { tooSmall: -0.5, min: 0.5, ideal: 2.5, max: 5, tooLarge: 8 },
    sleeve: { tooSmall: -3, min: -1, ideal: 1.5, max: 4, tooLarge: 7 },
  },
  unknown: {
    // Deliberately wide: with no garment type we cannot be opinionated, and a
    // confident wrong verdict is worse than a hedged one.
    chest: { tooSmall: -3, min: 1, ideal: 9, max: 20, tooLarge: 30 },
    waist: { tooSmall: -4, min: 0, ideal: 8, max: 20, tooLarge: 32 },
    hip: { tooSmall: -3, min: 0, ideal: 7, max: 18, tooLarge: 28 },
    shoulder: { tooSmall: -2, min: -0.5, ideal: 1.5, max: 4, tooLarge: 7 },
  },
};

/**
 * Per-retailer overrides, merged over `EASE_BY_GARMENT_TYPE`.
 *
 * Keyed by `RetailerAdapter.id`. This is where brand-specific sizing character
 * gets encoded once it has been measured against real garments — Shein running
 * small, Zara's inconsistent shoulder cut, and so on.
 *
 * Empty by design: every entry added here should come from measured garments,
 * not from reputation.
 */
export const EASE_OVERRIDES_BY_RETAILER: Record<
  string,
  Partial<Record<GarmentType, EaseTable>>
> = {};

/** Resolve the ease band for a retailer + garment type + measurement. */
export function easeBandFor(
  garmentType: GarmentType,
  measurement: MeasurementKey,
  retailerId?: string,
): EaseBand | null {
  const override = retailerId
    ? EASE_OVERRIDES_BY_RETAILER[retailerId]?.[garmentType]?.[measurement]
    : undefined;

  return override ?? EASE_BY_GARMENT_TYPE[garmentType][measurement] ?? null;
}

// ---------------------------------------------------------------------------
// Confidence
// ---------------------------------------------------------------------------

/**
 * Confidence penalties, applied multiplicatively to a base of 1.
 *
 * `BASIS_UNKNOWN` is the heaviest single penalty in the file, and deliberately
 * so: not knowing whether a chart measures the body or the flat garment is the
 * one ambiguity that can invert a verdict outright rather than merely blur it.
 */
export const CONFIDENCE = {
  /** Chart did not state body-vs-garment measurement basis. */
  BASIS_UNKNOWN: 0.55,
  /** Chart came from the LLM fallback rather than a hand-written adapter. */
  SOURCE_LLM_FALLBACK: 0.8,
  /** Garment type could not be determined. */
  GARMENT_TYPE_UNKNOWN: 0.85,
  /** Multiplier per comparable measurement, saturating — more overlap is better. */
  PER_OVERLAP: [0.0, 0.6, 0.8, 0.92, 1.0] as const,
  /** Floor applied to landmark-visibility scaling so one weak joint is not fatal. */
  MIN_LANDMARK_FACTOR: 0.6,
  /**
   * The retailer's own published range straddles two verdicts for this body.
   * Milder than BASIS_UNKNOWN: the ambiguity is bounded and honestly reported,
   * not a coin flip on which direction the whole comparison runs.
   */
  RANGE_SPANS_VERDICTS: 0.85,
} as const;

/** Circumference approximations are weaker evidence than direct width spans. */
export const CIRCUMFERENCE_CONFIDENCE_PENALTY = 0.9;
