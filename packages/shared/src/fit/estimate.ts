import type { BodyMeasurements } from '../types/body.js';
import type { SizeChart } from '../types/product.js';
import type { FitEstimate } from '../types/fit.js';

/**
 * Score how a single size of a garment will fit a given body.
 *
 * The comparison is per-measurement: for each dimension present in *both* the
 * body and the chart row, compute ease (`garment - body`) in centimetres,
 * convert the chart's unit if needed, then reduce those deltas to one verdict.
 *
 * Two details decide whether this is right or garbage:
 *
 * - `sizeChart.basis`. A 'body' chart already describes the wearer, so ease is
 *   baked in by the retailer. A 'garment' chart is a flat measurement, so the
 *   required ease depends on garment type. Treating one as the other inverts
 *   verdicts. When basis is 'unknown', assume the more common 'body' and drop
 *   confidence accordingly.
 * - The tightest dimension dominates. A jacket that fits everywhere except the
 *   shoulders does not fit. Reduce with something closer to a min than a mean.
 *
 * @param body Measurements from `deriveMeasurements`.
 * @param sizeChart The retailer's chart, from an adapter or the LLM fallback.
 * @param size Size label; must be a key of `sizeChart.measurements`.
 * @throws If `size` is not present in the chart.
 *
 * TODO(fit): implement.
 *   1. Look up the chart row; throw if absent.
 *   2. Normalise the row to cm (`unit === 'in'` → multiply by 2.54).
 *   3. Build MeasurementDelta[] over the intersection of body ∩ chart keys.
 *   4. Apply basis handling and per-garment-type ease targets.
 *   5. Reduce to a verdict, weighting the tightest dimension hardest.
 *   6. Confidence from: overlap count, basis known/unknown, chart source.
 *   7. Write a one-line rationale naming the dimension that drove the verdict.
 */
export function estimateFit(
  _body: BodyMeasurements,
  _sizeChart: SizeChart,
  _size: string,
): FitEstimate {
  throw new Error('not implemented');
}
