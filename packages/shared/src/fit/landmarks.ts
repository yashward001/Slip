import type { PoseLandmark } from '../types/body.js';

/**
 * MediaPipe Pose Landmarker's 33-point topology.
 *
 * Named so the fit math reads as anatomy rather than array indices — an
 * off-by-one here produces a plausible-looking but wrong measurement, which is
 * the worst kind of bug for this system to have.
 */
export const LM = {
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

export const POSE_LANDMARK_COUNT = 33;

/**
 * The joints the fit engine cannot work without. If any of these is missing or
 * below the visibility threshold, the scan is rejected rather than estimated
 * from — a confidently wrong measurement is worse than asking for a retake.
 */
export const REQUIRED_LANDMARKS: readonly number[] = [
  LM.NOSE,
  LM.LEFT_SHOULDER,
  LM.RIGHT_SHOULDER,
  LM.LEFT_HIP,
  LM.RIGHT_HIP,
  LM.LEFT_ANKLE,
  LM.RIGHT_ANKLE,
];

/** Thrown when landmarks are unusable. Carries which joints failed. */
export class PoseQualityError extends Error {
  constructor(
    message: string,
    readonly missingLandmarks: number[] = [],
  ) {
    super(message);
    this.name = 'PoseQualityError';
  }
}

/** Read a landmark by index, throwing rather than returning undefined. */
export function at(landmarks: readonly PoseLandmark[], index: number): PoseLandmark {
  const landmark = landmarks[index];
  if (!landmark) {
    throw new PoseQualityError(`Missing pose landmark ${index}`, [index]);
  }
  return landmark;
}

/** Euclidean distance between two landmarks in 3D. */
export function distance3d(a: PoseLandmark, b: PoseLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Distance in the frontal plane only, ignoring depth. */
export function distance2d(a: PoseLandmark, b: PoseLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Component-wise midpoint. */
export function midpoint(a: PoseLandmark, b: PoseLandmark): PoseLandmark {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    visibility: Math.min(a.visibility, b.visibility),
  };
}

/** Linear interpolation between two landmarks. `t` of 0 returns `a`. */
export function lerp(a: PoseLandmark, b: PoseLandmark, t: number): PoseLandmark {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    visibility: Math.min(a.visibility, b.visibility),
  };
}

/**
 * Ellipse circumference by Ramanujan's approximation.
 *
 * Body cross-sections are closer to ellipses than circles, and this
 * approximation is accurate to well under a percent across the eccentricities
 * a human torso produces — far better than our width and depth inputs.
 */
export function ellipseCircumference(semiMajor: number, semiMinor: number): number {
  const a = Math.max(semiMajor, semiMinor);
  const b = Math.min(semiMajor, semiMinor);
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}
