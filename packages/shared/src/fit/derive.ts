import type { BodyMeasurements, PoseWorldLandmarks } from '../types/body.js';
import {
  CROWN_ABOVE_NOSE_RATIO,
  DEPTH_TO_WIDTH_RATIO,
  LANDMARK_TO_SURFACE_WIDTH,
  MAX_HEIGHT_CM,
  MIN_HEIGHT_CM,
  MIN_LANDMARK_VISIBILITY,
  WAIST_INTERPOLATION_FACTOR,
} from './constants.js';
import {
  LM,
  POSE_LANDMARK_COUNT,
  PoseQualityError,
  REQUIRED_LANDMARKS,
  at,
  distance3d,
  ellipseCircumference,
  lerp,
  midpoint,
} from './landmarks.js';

/**
 * Convert pose landmarks into real-world centimetre measurements.
 *
 * ## Why world landmarks
 *
 * This consumes MediaPipe's **world** landmarks — metres, origin at the hip
 * midpoint — not the normalised ones. Normalised x is divided by image width
 * and normalised y by image height, so distances computed from them are
 * skewed by the photo's aspect ratio. World landmarks are aspect-correct and
 * already metric, which removes an entire class of silent error.
 *
 * ## Anchor and scale
 *
 * World landmarks are metric but their absolute scale is only MediaPipe's
 * estimate — it does not know how tall the person is. So we measure the
 * crown-to-ground span in MediaPipe's metres, compare it against the height
 * the user actually typed in, and correct every measurement by that ratio.
 * The user's height is the single piece of ground truth in the system, and
 * this is where it enters.
 *
 * ## What is measured vs. approximated
 *
 * Widths and lengths are direct landmark spans — strong signal.
 * Circumferences are not observable from one frontal photo: MediaPipe's `z` is
 * too noisy to measure depth, so depth is estimated as a documented fraction
 * of width and the cross-section modelled as an ellipse. That approximation is
 * the weakest link in the chain, and `estimateFit` discounts confidence for
 * any verdict that leans on it.
 *
 * @param worldLandmarks 33 MediaPipe world landmarks, metres, frontal full-body.
 * @param heightCm The user's real height. The only ground-truth input.
 * @throws {PoseQualityError} If landmarks are missing, too few, or too occluded
 *   to trust, or if `heightCm` is outside the plausible human range. Rejecting
 *   the scan is deliberate: a confidently wrong measurement is worse than a
 *   retake prompt.
 */
export function deriveMeasurements(
  worldLandmarks: PoseWorldLandmarks,
  heightCm: number,
): BodyMeasurements {
  // --- 1. Validate -------------------------------------------------------
  if (heightCm < MIN_HEIGHT_CM || heightCm > MAX_HEIGHT_CM) {
    throw new PoseQualityError(
      `Height ${heightCm}cm is outside the supported range ${MIN_HEIGHT_CM}–${MAX_HEIGHT_CM}cm`,
    );
  }

  if (worldLandmarks.length < POSE_LANDMARK_COUNT) {
    throw new PoseQualityError(
      `Expected ${POSE_LANDMARK_COUNT} pose landmarks, received ${worldLandmarks.length}`,
    );
  }

  const occluded = REQUIRED_LANDMARKS.filter(
    (index) => at(worldLandmarks, index).visibility < MIN_LANDMARK_VISIBILITY,
  );
  if (occluded.length > 0) {
    throw new PoseQualityError(
      'Some body landmarks are not clearly visible. Stand facing the camera with your whole body in frame.',
      occluded,
    );
  }

  // --- 2. Scale factor ---------------------------------------------------
  const nose = at(worldLandmarks, LM.NOSE);
  const leftShoulder = at(worldLandmarks, LM.LEFT_SHOULDER);
  const rightShoulder = at(worldLandmarks, LM.RIGHT_SHOULDER);
  const leftHip = at(worldLandmarks, LM.LEFT_HIP);
  const rightHip = at(worldLandmarks, LM.RIGHT_HIP);

  const shoulderMid = midpoint(leftShoulder, rightShoulder);
  const hipMid = midpoint(leftHip, rightHip);

  // MediaPipe marks no crown. Extend above the nose by a multiple of the
  // nose→shoulder span, which brackets the neck and lower skull.
  const noseToShoulder = Math.abs(shoulderMid.y - nose.y);
  const crownY = nose.y - CROWN_ABOVE_NOSE_RATIO * noseToShoulder;

  // Ground is the lowest point on either foot. Heel and toe both matter —
  // which is lower depends on stance.
  const groundY = Math.max(
    at(worldLandmarks, LM.LEFT_HEEL).y,
    at(worldLandmarks, LM.RIGHT_HEEL).y,
    at(worldLandmarks, LM.LEFT_FOOT_INDEX).y,
    at(worldLandmarks, LM.RIGHT_FOOT_INDEX).y,
    at(worldLandmarks, LM.LEFT_ANKLE).y,
    at(worldLandmarks, LM.RIGHT_ANKLE).y,
  );

  const estimatedHeightM = groundY - crownY;
  if (!Number.isFinite(estimatedHeightM) || estimatedHeightM <= 0) {
    throw new PoseQualityError(
      'Could not measure your full height from this photo. Make sure your head and feet are both in frame.',
    );
  }

  // MediaPipe's metres → true centimetres, anchored on the entered height.
  const cmPerUnit = heightCm / estimatedHeightM;

  const toCm = (unitDistance: number): number => unitDistance * cmPerUnit;

  // --- 3. Direct spans ---------------------------------------------------
  const shoulderWidthCm = toCm(distance3d(leftShoulder, rightShoulder));
  const hipLandmarkWidthCm = toCm(distance3d(leftHip, rightHip));
  const torsoLengthCm = toCm(distance3d(shoulderMid, hipMid));

  // Arm is measured along the joints, not shoulder-to-wrist directly — a bent
  // elbow would otherwise read as a short arm.
  const armLengthCm =
    toCm(distance3d(leftShoulder, at(worldLandmarks, LM.LEFT_ELBOW))) +
    toCm(distance3d(at(worldLandmarks, LM.LEFT_ELBOW), at(worldLandmarks, LM.LEFT_WRIST)));

  const inseamCm =
    toCm(distance3d(leftHip, at(worldLandmarks, LM.LEFT_KNEE))) +
    toCm(distance3d(at(worldLandmarks, LM.LEFT_KNEE), at(worldLandmarks, LM.LEFT_ANKLE)));

  // --- 4. Circumferences -------------------------------------------------
  // Landmark spans sit inside the silhouette, so scale to surface width first,
  // then model the cross-section as an ellipse with an estimated depth.
  const circumference = (
    surfaceWidthCm: number,
    region: keyof typeof DEPTH_TO_WIDTH_RATIO,
  ): number => {
    const depthCm = surfaceWidthCm * DEPTH_TO_WIDTH_RATIO[region];
    return ellipseCircumference(surfaceWidthCm / 2, depthCm / 2);
  };

  const chestWidthCm = shoulderWidthCm * LANDMARK_TO_SURFACE_WIDTH.chest;
  const hipWidthCm = hipLandmarkWidthCm * LANDMARK_TO_SURFACE_WIDTH.hip;

  // The natural waist has no landmark; interpolate between shoulder and hip.
  const waistLeft = lerp(leftShoulder, leftHip, WAIST_INTERPOLATION_FACTOR);
  const waistRight = lerp(rightShoulder, rightHip, WAIST_INTERPOLATION_FACTOR);
  const waistWidthCm = toCm(distance3d(waistLeft, waistRight)) * LANDMARK_TO_SURFACE_WIDTH.waist;

  return {
    shoulderWidthCm,
    chestCm: circumference(chestWidthCm, 'chest'),
    waistCm: circumference(waistWidthCm, 'waist'),
    hipCm: circumference(hipWidthCm, 'hip'),
    inseamCm,
    armLengthCm,
    torsoLengthCm,
  };
}
