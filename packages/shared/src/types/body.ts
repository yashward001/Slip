/**
 * A single MediaPipe Pose landmark.
 *
 * `x` and `y` are normalised to [0, 1] against image width/height. `z` is
 * depth relative to the hip midpoint in roughly the same scale as `x` —
 * treat it as weak signal. Pose Landmarker emits 33 of these.
 */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  /** MediaPipe's own confidence that this joint is visible, 0–1. */
  visibility: number;
}

/**
 * The 33-landmark output of a MediaPipe Pose Landmarker run.
 *
 * Captured client-side (side panel or phone camera) — the raw photo never has
 * to leave the device for fit estimation, only landmarks do.
 */
export type PoseLandmarks = PoseLandmark[];

/**
 * Body measurements in centimetres, derived from pose landmarks scaled by the
 * user's real height.
 *
 * Landmarks alone are scale-free — they tell us proportion, not size. Height
 * is the single real-world anchor the user types in, which converts every
 * normalised distance into centimetres. That is why `heightCm` is required on
 * `BodyProfile` and why every field here shares its unit.
 */
export interface BodyMeasurements {
  shoulderWidthCm: number;
  chestCm: number;
  waistCm: number;
  hipCm: number;
  inseamCm: number;
  armLengthCm: number;
  torsoLengthCm: number;
}

/**
 * A user's stored body profile — the input side of every fit estimate.
 */
export interface BodyProfile {
  id: string;
  userId: string;
  /** The anchor measurement. User-entered, the only ground truth we have. */
  heightCm: number;
  /** Raw landmarks, kept so measurements can be re-derived if the math improves. */
  poseLandmarks: PoseLandmarks;
  /** Derived from `poseLandmarks` + `heightCm` by `deriveMeasurements`. */
  measurements: BodyMeasurements;
  /** ISO 8601 timestamp. */
  createdAt: string;
}
