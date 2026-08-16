import type { BodyMeasurements } from '../types/body.js';
import type { MeasurementValue, SizeChart, SizeMeasurements } from '../types/product.js';
import type {
  FitCaveat,
  FitEstimate,
  FitVerdict,
  MeasurementDelta,
  MeasurementKey,
} from '../types/fit.js';
import { FIT_VERDICTS } from '../types/fit.js';
import {
  CIRCUMFERENCE_CONFIDENCE_PENALTY,
  CONFIDENCE,
  easeBandFor,
  type EaseBand,
} from './constants.js';
import { isRange, maxOf, midpointOf, minOf } from '../extract/measurement.js';

/** Options that refine an estimate without changing its meaning. */
export interface EstimateFitOptions {
  /** `RetailerAdapter.id`, enabling per-brand ease overrides. */
  retailerId?: string;
  /**
   * True when chest/waist/hip were taped rather than derived from a photo.
   *
   * The scan does not measure circumferences, it models them — landmark widths
   * treated as ellipses with an assumed depth ratio — which is what
   * `relies_on_estimated_circumference` warns about. A typed-in tape
   * measurement has no such approximation, so the caveat and its confidence
   * penalty would be simply wrong to apply here.
   */
  circumferencesAreMeasured?: boolean;
}

/** Which body measurement each chart dimension is compared against. */
const BODY_FIELD_FOR: Record<MeasurementKey, keyof BodyMeasurements | null> = {
  chest: 'chestCm',
  waist: 'waistCm',
  hip: 'hipCm',
  shoulder: 'shoulderWidthCm',
  inseam: 'inseamCm',
  sleeve: 'armLengthCm',
  // Garment length has no body counterpart — a shirt's hem length is a design
  // choice, not something a body "is". Excluded from scoring on purpose.
  length: null,
};

/** Measurements that come from our ellipse approximation rather than a direct span. */
const APPROXIMATED: ReadonlySet<MeasurementKey> = new Set<MeasurementKey>([
  'chest',
  'waist',
  'hip',
]);

const CM_PER_INCH = 2.54;

/**
 * Score how a single size of a garment will fit a given body.
 *
 * ## Handling `SizeChart.basis`
 *
 * Retailers publish charts under two incompatible conventions, and confusing
 * them inverts verdicts rather than merely blurring them. This is not
 * hypothetical: Zara's measure guide describes the *garment laid flat*, while
 * H&M's size guide describes the *wearer's body*. Two of our three retailers
 * sit on opposite sides of it.
 *
 * - `'garment'` — the garment measured flat. The number *is* the garment.
 * - `'body'` — the body the size is cut to fit. The retailer has already
 *   added their design ease; the number describes a person, not the cloth.
 *
 * Rather than branch the scoring logic, we normalise: for a `'body'` chart we
 * add the garment type's ideal design ease to reconstruct the implied garment
 * measurement. One ease table then works for both conventions, and a body that
 * exactly matches a `'body'` chart lands precisely on ideal ease — 'good'.
 *
 * When basis is `'unknown'` we assume `'body'`, the more common convention,
 * and both cut confidence and emit a `basis_unknown` caveat. We do not silently
 * pick an interpretation.
 *
 * ## Reasoning over ranges
 *
 * H&M publishes measurements as intervals (`"73-75"` cm). That interval is
 * information, so it survives to here rather than being collapsed to a
 * midpoint at parse time: a body inside the interval fits the size on *any*
 * reading, while one near an edge fits on only some. Each bound is classified
 * separately — agreement is a confident verdict, disagreement is a real
 * ambiguity that shows up as reduced confidence rather than a coin flip
 * presented as fact.
 *
 * ## Reducing to one verdict
 *
 * The tightest dimension dominates. A jacket that fits everywhere except the
 * shoulders does not fit, so any dimension scoring tighter than 'good' sets the
 * verdict outright. Only when nothing is tight do we take the loosest reading.
 *
 * @param body Measurements from `deriveMeasurements`.
 * @param sizeChart The retailer's chart, from an adapter or the LLM fallback.
 * @param size Size label; must be a key of `sizeChart.measurements`.
 * @throws If `size` is not present in the chart.
 */
export function estimateFit(
  body: BodyMeasurements,
  sizeChart: SizeChart,
  size: string,
  options: EstimateFitOptions = {},
): FitEstimate {
  // --- 1. Look up the row ------------------------------------------------
  const row: SizeMeasurements | undefined = sizeChart.measurements[size];
  if (!row) {
    throw new Error(
      `Size "${size}" is not present in this size chart (have: ${Object.keys(sizeChart.measurements).join(', ')})`,
    );
  }

  // --- 2. Normalise the chart to centimetres -----------------------------
  const toCm = (value: MeasurementValue): MeasurementValue => {
    if (sizeChart.unit !== 'in') return value;
    return isRange(value)
      ? { min: value.min * CM_PER_INCH, max: value.max * CM_PER_INCH }
      : value * CM_PER_INCH;
  };

  // Basis 'unknown' is treated as 'body' — the more common convention — but
  // never silently: the caveat and confidence penalty both fire below.
  const treatAsBodyChart = sizeChart.basis === 'body' || sizeChart.basis === 'unknown';

  const retailerId = options.retailerId ?? sizeChart.retailerId;

  // --- 3. Build deltas over the chart ∩ body overlap ---------------------
  const deltas: MeasurementDelta[] = [];
  let leansOnApproximation = false;
  let anyAmbiguousRange = false;

  for (const [key, rawValue] of Object.entries(row) as [
    MeasurementKey,
    MeasurementValue | undefined,
  ][]) {
    if (rawValue == null) continue;

    const bodyField = BODY_FIELD_FOR[key];
    if (!bodyField) continue;

    const band = easeBandFor(sizeChart.garmentType, key, retailerId);
    if (!band) continue;

    const bodyCm = body[bodyField];
    const chartCm = toCm(rawValue);

    // A 'body' chart states the wearer, not the cloth — reconstruct the
    // implied garment measurement so one ease table serves both conventions.
    const shift = treatAsBodyChart ? band.ideal : 0;
    const garmentMin = minOf(chartCm) + shift;
    const garmentMax = maxOf(chartCm) + shift;

    // Classify both ends. Agreement means the interval is decisive.
    const verdictMin = classify(garmentMin - bodyCm, band);
    const verdictMax = classify(garmentMax - bodyCm, band);
    const decisive = verdictMin === verdictMax;
    if (!decisive) anyAmbiguousRange = true;

    // The tighter reading governs — a size that might be too small is a size
    // worth warning about.
    const verdict =
      FIT_VERDICTS.indexOf(verdictMin) <= FIT_VERDICTS.indexOf(verdictMax)
        ? verdictMin
        : verdictMax;

    if (APPROXIMATED.has(key)) leansOnApproximation = true;

    const garmentMid = (garmentMin + garmentMax) / 2;

    deltas.push({
      measurement: key,
      bodyCm,
      garmentCm: garmentMid,
      deltaCm: garmentMid - bodyCm,
      ...(isRange(chartCm) ? { garmentRangeCm: { min: garmentMin, max: garmentMax } } : {}),
      verdict,
      chartUnit: sizeChart.unit,
    });
  }

  if (deltas.length === 0) {
    return {
      size,
      verdict: 'good',
      confidence: 0,
      perMeasurementDeltas: [],
      caveats: ['few_comparable_measurements'],
      rationale: 'This chart shares no measurements we can compare against your body.',
    };
  }

  // --- 4. Reduce — tightest dimension wins -------------------------------
  const indices = deltas.map((d) => FIT_VERDICTS.indexOf(d.verdict));
  const tightest = Math.min(...indices);
  const loosest = Math.max(...indices);
  const goodIndex = FIT_VERDICTS.indexOf('good');

  const verdictIndex = tightest < goodIndex ? tightest : loosest;
  const verdict: FitVerdict = FIT_VERDICTS[verdictIndex] ?? 'good';

  // The dimension that actually drove the verdict — what the rationale names.
  const drivingDelta = deltas[indices.indexOf(verdictIndex)] ?? deltas[0]!;

  // --- 5. Confidence -----------------------------------------------------
  const caveats: FitCaveat[] = [];
  let confidence = 1;

  const overlapFactor =
    CONFIDENCE.PER_OVERLAP[Math.min(deltas.length, CONFIDENCE.PER_OVERLAP.length - 1)] ?? 1;
  confidence *= overlapFactor;
  if (deltas.length < 2) caveats.push('few_comparable_measurements');

  if (sizeChart.basis === 'unknown') {
    confidence *= CONFIDENCE.BASIS_UNKNOWN;
    caveats.push('basis_unknown');
  }

  if (sizeChart.source === 'llm-fallback') {
    confidence *= CONFIDENCE.SOURCE_LLM_FALLBACK;
    caveats.push('chart_from_llm_fallback');
  }

  if (sizeChart.garmentType === 'unknown') {
    confidence *= CONFIDENCE.GARMENT_TYPE_UNKNOWN;
    caveats.push('garment_type_unknown');
  }

  if (leansOnApproximation && !options.circumferencesAreMeasured) {
    confidence *= CIRCUMFERENCE_CONFIDENCE_PENALTY;
    caveats.push('relies_on_estimated_circumference');
  }

  // A published range that straddles two verdicts is genuine ambiguity in the
  // retailer's own data, not in our measurement of the user.
  if (anyAmbiguousRange) {
    confidence *= CONFIDENCE.RANGE_SPANS_VERDICTS;
    caveats.push('size_range_spans_verdicts');
  }

  return {
    size,
    verdict,
    confidence: Math.max(0, Math.min(1, confidence)),
    perMeasurementDeltas: deltas,
    caveats,
    rationale: buildRationale(verdict, drivingDelta, sizeChart.basis === 'unknown'),
  };
}

/** Place one dimension's ease on the five-point verdict scale. */
function classify(deltaCm: number, band: EaseBand): FitVerdict {
  if (deltaCm < band.tooSmall) return 'too_small';
  if (deltaCm < band.min) return 'snug';
  if (deltaCm <= band.max) return 'good';
  if (deltaCm <= band.tooLarge) return 'loose';
  return 'too_large';
}

/** One sentence naming the dimension that decided the verdict. */
function buildRationale(
  verdict: FitVerdict,
  driving: MeasurementDelta,
  basisUnknown: boolean,
): string {
  const cm = Math.abs(driving.deltaCm).toFixed(1);
  const noun = driving.measurement;

  const core =
    verdict === 'good'
      ? `About ${cm}cm of room at the ${noun} — close to how this is meant to sit.`
      : verdict === 'snug' || verdict === 'too_small'
        ? `Tight at the ${noun}: ${cm}cm less room than this cut usually needs.`
        : `Roomy at the ${noun}: ${cm}cm more than this cut usually has.`;

  return basisUnknown
    ? `${core} The retailer didn't say whether their chart measures bodies or garments, so treat this as a rough read.`
    : core;
}

/** Re-exported so callers can render a range without importing from extract. */
export { midpointOf };
