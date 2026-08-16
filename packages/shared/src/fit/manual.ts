import type { BodyMeasurements } from '../types/body.js';
import { MAX_HEIGHT_CM, MIN_HEIGHT_CM } from './constants.js';

/**
 * Body measurements the user typed in, rather than ones derived from a photo.
 *
 * ## Why this path exists
 *
 * Chrome cannot show a camera permission prompt over a side panel, so the
 * scan cannot run there at all. Typing numbers needs no permission.
 *
 * ## Why it is not a downgrade
 *
 * The scan does not measure circumferences; it *models* them, taking landmark
 * widths and treating each cross-section as an ellipse with an assumed
 * depth-to-width ratio. That is why scanned profiles carry the
 * `relies_on_estimated_circumference` caveat. A tape measure around an actual
 * chest has no such problem, so these profiles do not carry it.
 *
 * What the user cannot easily self-measure — shoulder width, arm length, torso
 * length — is estimated from height instead, and `estimatedFields` says which,
 * so nothing downstream has to guess what was measured and what was inferred.
 */
export interface ManualMeasurementsInput {
  heightCm: number;
  /** Fullest part of the chest, tape level and snug. */
  chestCm: number;
  /** Natural waist, above the navel — not the trouser waistband. */
  waistCm: number;
  /** Fullest part of the seat. */
  hipCm: number;
  /** Crotch to floor. Estimated from height when absent. */
  inseamCm?: number;
  /** Across the back, shoulder point to shoulder point. */
  shoulderWidthCm?: number;
  /** Shoulder point to wrist. */
  armLengthCm?: number;
}

/** Thrown when a typed measurement is outside the plausible human range. */
export class ManualMeasurementError extends Error {
  constructor(
    message: string,
    readonly field: string,
  ) {
    super(message);
    this.name = 'ManualMeasurementError';
  }
}

/**
 * Population-average proportions of standing height.
 *
 * Used only for dimensions the user did not supply. They are averages and are
 * reported as estimated rather than passed off as measured — a garment chart
 * comparison against an inferred shoulder width deserves less weight than one
 * against a taped chest.
 */
const HEIGHT_RATIO = {
  /** Biacromial breadth. */
  shoulderWidthCm: 0.245,
  /** Crotch height. */
  inseamCm: 0.45,
  /** Acromion to wrist, arm hanging. */
  armLengthCm: 0.315,
  /** Shoulder to hip along the trunk. */
  torsoLengthCm: 0.3,
} as const;

/** Plausible ranges. Wide on purpose: this rejects typos, not unusual bodies. */
const RANGE: Record<string, readonly [number, number]> = {
  chestCm: [50, 200],
  waistCm: [40, 200],
  hipCm: [50, 200],
  inseamCm: [40, 120],
  shoulderWidthCm: [25, 70],
  armLengthCm: [35, 100],
};

function check(field: string, value: number | undefined): void {
  if (value === undefined) return;

  const bounds = RANGE[field];
  if (!bounds) return;

  if (!Number.isFinite(value) || value < bounds[0] || value > bounds[1]) {
    throw new ManualMeasurementError(
      `${field} must be between ${bounds[0]} and ${bounds[1]} cm.`,
      field,
    );
  }
}

/**
 * Build a full measurement set from what the user typed.
 *
 * @throws {ManualMeasurementError} If any value is outside its plausible range.
 */
export function measurementsFromManual(input: ManualMeasurementsInput): {
  measurements: BodyMeasurements;
  /** Fields inferred from height because the user did not supply them. */
  estimatedFields: (keyof BodyMeasurements)[];
} {
  const { heightCm } = input;
  if (!Number.isFinite(heightCm) || heightCm < MIN_HEIGHT_CM || heightCm > MAX_HEIGHT_CM) {
    throw new ManualMeasurementError(
      `Height must be between ${MIN_HEIGHT_CM} and ${MAX_HEIGHT_CM} cm.`,
      'heightCm',
    );
  }

  for (const field of ['chestCm', 'waistCm', 'hipCm', 'inseamCm', 'shoulderWidthCm', 'armLengthCm'])
    check(field, input[field as keyof ManualMeasurementsInput]);

  const estimatedFields: (keyof BodyMeasurements)[] = [];

  /** Take what was given, or fall back to a proportion of height. */
  const orEstimate = (
    field: keyof typeof HEIGHT_RATIO,
    supplied: number | undefined,
  ): number => {
    if (supplied !== undefined) return supplied;
    estimatedFields.push(field);
    return heightCm * HEIGHT_RATIO[field];
  };

  return {
    measurements: {
      chestCm: input.chestCm,
      waistCm: input.waistCm,
      hipCm: input.hipCm,
      shoulderWidthCm: orEstimate('shoulderWidthCm', input.shoulderWidthCm),
      inseamCm: orEstimate('inseamCm', input.inseamCm),
      armLengthCm: orEstimate('armLengthCm', input.armLengthCm),
      // Never asked for: nobody knows their own torso length, and no size
      // chart is compared against it.
      torsoLengthCm: orEstimate('torsoLengthCm', undefined),
    },
    estimatedFields,
  };
}
