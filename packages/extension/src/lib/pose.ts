import type { PoseLandmarks } from '@slip/shared';

/**
 * MediaPipe Pose Landmarker — STUBBED.
 *
 * Runs client-side by design: the user's body photo never has to leave the
 * device. Only the 33 resulting landmarks plus their typed height go to the
 * backend, which is what makes the fit estimate possible without uploading a
 * photo of someone's body to our servers.
 *
 * TODO(pose): implement.
 *   [ ] Bundle the .task model file rather than fetching from a CDN — MV3's
 *       content security policy blocks remote code, and a CDN fetch at runtime
 *       is a review risk. `pose_landmarker_lite.task` is ~5MB.
 *   [ ] Ship the WASM binaries as an extension web-accessible resource and
 *       point FilesetResolver at chrome.runtime.getURL(...).
 *   [ ] Use runningMode 'IMAGE' for a still photo; 'VIDEO' only if we add a
 *       live guided-capture flow.
 *   [ ] Reject the capture when key joints fall below a visibility threshold —
 *       a bad pose produces a confidently wrong measurement, which is worse
 *       than asking the user to retake it.
 */

/** Load the model. Expensive; call once and cache. */
export async function initPoseLandmarker(): Promise<void> {
  // TODO: FilesetResolver.forVisionTasks(...) + PoseLandmarker.createFromOptions(...)
  throw new Error('not implemented');
}

/**
 * Detect pose landmarks in a full-body photo.
 *
 * @throws If the model is not loaded or no person is detected.
 */
export async function detectPose(_image: ImageBitmap | HTMLImageElement): Promise<PoseLandmarks> {
  throw new Error('not implemented');
}
