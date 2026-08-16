/**
 * A single MediaPipe Pose landmark.
 *
 * Interpretation depends on which array it came from — see `PoseLandmarks`
 * vs `PoseWorldLandmarks` below. `visibility` is MediaPipe's own confidence
 * that the joint is visible, 0–1, and means the same thing in both.
 */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/**
 * The 33 normalised landmarks: `x` divided by image width, `y` by image height.
 *
 * IMPORTANT: because x and y are normalised against *different* denominators,
 * a horizontal span of 0.1 and a vertical span of 0.1 are not the same real
 * distance unless the image is square. Do not compute distances from these
 * without correcting for aspect ratio — use `PoseWorldLandmarks` instead.
 *
 * Retained on `BodyProfile` for debugging and for re-deriving measurements if
 * the math changes, not for measurement itself.
 */
export type PoseLandmarks = PoseLandmark[];

/**
 * The 33 world landmarks: metres, origin at the midpoint of the hips.
 *
 * Aspect-correct and already metric, which makes these the correct input for
 * measurement. Their absolute scale is only an estimate, which is exactly what
 * the user's entered height corrects — see `deriveMeasurements`.
 */
export type PoseWorldLandmarks = PoseLandmark[];

/**
 * Body measurements in centimetres.
 *
 * Widths are direct landmark spans and are the strongest signal here.
 * Circumferences cannot be observed from a single frontal photo and are
 * approximated from width plus a depth ratio — see `fit/constants.ts`. That
 * weakness is carried through into `FitEstimate.confidence`, not hidden.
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
 *
 * Built once during onboarding by the `/scan` page. Note that the scan
 * captures two photos for two incompatible purposes: a full-body shot, which
 * produces the landmarks below and is never uploaded anywhere, and an
 * upper-body portrait, which is uploaded to YouCam once and referenced by
 * `youcamFileId` thereafter. See the README on why these cannot be one photo.
 */
/** Where a profile's numbers came from. */
export type BodyProfileSource = 'scan' | 'manual';

export interface BodyProfile {
  id: string;
  userId: string;
  /** The anchor measurement. User-entered, the only ground truth we have. */
  heightCm: number;
  /**
   * Normalised landmarks. Kept for debugging and re-derivation.
   * Null on a manual profile — there is no pose behind typed measurements.
   */
  poseLandmarks: PoseLandmarks | null;
  /** Metric landmarks. What `deriveMeasurements` actually consumes. */
  poseWorldLandmarks: PoseWorldLandmarks | null;
  /** Derived from `poseWorldLandmarks` + `heightCm`, or typed in directly. */
  measurements: BodyMeasurements;
  /**
   * How the measurements were obtained.
   *
   * Load-bearing, not bookkeeping: a scan models chest/waist/hip from landmark
   * widths, so those estimates carry a caveat and a confidence penalty. Typed
   * measurements are taped and carry neither.
   */
  source: BodyProfileSource;
  /**
   * Whether a try-on portrait has been stored for this profile.
   *
   * Exposed rather than the path itself: clients need to know whether to ask
   * for a photo, and nothing outside the backend should be constructing
   * storage paths.
   */
  hasPortrait: boolean;
  /**
   * YouCam's id for the user's uploaded try-on portrait. Null until the first
   * try-on. Uploaded files live 30 days, after which this must be re-uploaded.
   */
  youcamFileId: string | null;
  /** ISO 8601. When `youcamFileId` stops being usable. */
  youcamFileExpiresAt: string | null;
  /** ISO 8601 timestamp. */
  createdAt: string;
}
