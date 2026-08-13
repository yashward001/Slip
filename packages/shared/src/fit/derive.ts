import type { BodyMeasurements, PoseLandmarks } from '../types/body.js';

/**
 * Convert scale-free pose landmarks into real-world centimetre measurements.
 *
 * Landmarks are normalised to the image frame, so they encode proportion but
 * not size. `heightCm` is the anchor: the pixel distance from the head to the
 * ankle midpoint corresponds to a known number of centimetres, which yields a
 * cm-per-normalised-unit scale factor that every other distance is multiplied by.
 *
 * Circumferences (chest, waist, hip) are not directly observable from a single
 * frontal pose — landmarks only give width. The implementation will need an
 * ellipse or anthropometric-ratio approximation, and its error should be
 * reflected in `FitEstimate.confidence` downstream.
 *
 * @param landmarks 33-point MediaPipe Pose Landmarker output, frontal full-body.
 * @param heightCm The user's real height. The only ground-truth input.
 * @throws If landmarks are missing required joints or `heightCm` is implausible.
 *
 * TODO(fit): implement.
 *   1. Validate: 33 landmarks present, key joints above a visibility threshold.
 *   2. Scale factor: heightCm / normalised head-to-ankle distance.
 *   3. Widths: shoulder (11↔12), hip (23↔24) — direct landmark distances.
 *   4. Lengths: inseam (23→27), arm (11→13→15), torso (11/12 mid → 23/24 mid).
 *   5. Circumferences: approximate from width + depth ratio. Document the model.
 */
export function deriveMeasurements(_landmarks: PoseLandmarks, _heightCm: number): BodyMeasurements {
  throw new Error('not implemented');
}
