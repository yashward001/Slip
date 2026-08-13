import type { PoseLandmarks } from '@slip/shared';

/**
 * Pose detection on React Native — STUBBED, and the one place where the
 * "pose runs client-side" rule needs a different implementation per client.
 *
 * `@mediapipe/tasks-vision` is a browser package: it wants WASM, a DOM canvas,
 * and `FilesetResolver`. None of that exists in React Native's JS runtime, so
 * the extension's `lib/pose.ts` cannot be reused here as-is.
 *
 * TODO(pose-mobile): pick one before building the scan flow —
 *   [ ] MediaPipe Tasks native SDKs via an Expo config plugin / dev client.
 *       Best accuracy and fully on-device, but drops the managed workflow.
 *   [ ] `react-native-vision-camera` + a frame processor with a pose model.
 *       Also requires a dev client.
 *   [ ] Run the existing web MediaPipe build inside a hidden WebView and pass
 *       landmarks back over the bridge. Ugly, slower, but keeps managed Expo
 *       and reuses the extension's exact pose code.
 *   [ ] Send the photo to the backend for pose detection. Simplest, but breaks
 *       the privacy property that a body photo never leaves the device —
 *       take this one only as a deliberate trade, not by default.
 */

/** Detect pose landmarks in a captured photo. */
export async function detectPose(_photoUri: string): Promise<PoseLandmarks> {
  throw new Error('not implemented');
}
