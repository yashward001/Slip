import {
  FilesetResolver,
  PoseLandmarker,
  type PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';
import type { PoseLandmarks, PoseWorldLandmarks } from '@slip/shared';

/**
 * MediaPipe Pose Landmarker — the project's single pose implementation.
 *
 * This runs in the browser, inside the page the extension iframes and the
 * mobile app loads in a WebView. That is the whole reason `@slip/scan` exists:
 * one implementation, no native modules, no Metro compatibility problem, and
 * the user's body photo never leaves their device.
 *
 * ## Assets
 *
 * The WASM binaries and the `.task` model are served from our own origin, not
 * a CDN. MV3's content security policy blocks remote code outright, so a CDN
 * fetch would fail inside the extension — and shipping the model ourselves
 * also means the scan works offline after first load.
 */

let landmarker: PoseLandmarker | null = null;
let loading: Promise<PoseLandmarker> | null = null;

/**
 * Both files are copied into the bundle by the build — see README.
 *
 * Absolute, and deliberately so. These were `'./wasm'` and `'./models/…'`,
 * which resolve against the *document* URL. The backend serves the page at
 * `/scan` with no trailing slash, so they resolved to `/wasm` and `/models/…`
 * and 404'd. Vite's `base` does not reach them: it rewrites the asset
 * references it emits, not hand-written strings fetched at runtime, so the
 * same bug had to be fixed twice in two places.
 *
 * The failure landed one step into onboarding — the height question rendered
 * fine, and the model only failed once the camera step asked for it.
 */
const WASM_PATH = '/scan/wasm';
const MODEL_PATH = '/scan/models/pose_landmarker_lite.task';

/**
 * Load the model. Expensive (several MB) — call once and reuse.
 *
 * Concurrent callers share one load rather than racing two downloads.
 */
export async function initPoseLandmarker(): Promise<PoseLandmarker> {
  if (landmarker) return landmarker;

  loading ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);

    const create = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate },
        runningMode: 'IMAGE',
        numPoses: 1,
        // A body scan is a still photo, so we can afford strict thresholds —
        // rejecting a bad capture is much cheaper than a wrong measurement.
        minPoseDetectionConfidence: 0.6,
        minPosePresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
        outputSegmentationMasks: false,
      });

    /**
     * GPU first, CPU as a real fallback.
     *
     * This retry was described in a comment here but never actually written,
     * so any context without a usable GPU — some WebViews, and a sandboxed
     * extension panel among them — failed outright at "Could not load the pose
     * model". Since this runs once per user at onboarding, a slower CPU pass
     * is enormously better than no scan at all.
     */
    let instance: PoseLandmarker;
    try {
      instance = await create('GPU');
    } catch (e) {
      console.warn('[slip/scan] GPU delegate unavailable, falling back to CPU.', e);
      instance = await create('CPU');
    }

    landmarker = instance;
    return instance;
  })();

  try {
    return await loading;
  } catch (e) {
    loading = null;
    throw new Error(`Could not load the pose model: ${(e as Error).message}`, { cause: e });
  }
}

export interface DetectedPose {
  /** Normalised to the image frame. Kept for debugging and re-derivation. */
  landmarks: PoseLandmarks;
  /** Metric, hip-centred. What measurements are actually derived from. */
  worldLandmarks: PoseWorldLandmarks;
}

/**
 * Detect a pose in a captured still.
 *
 * Returns both landmark sets: normalised coordinates are skewed by the photo's
 * aspect ratio and are unsafe to measure from, while world landmarks are
 * metric and aspect-correct. `deriveMeasurements` consumes the latter.
 *
 * @throws If no person is found in the frame.
 */
export async function detectPose(image: ImageBitmap | HTMLImageElement): Promise<DetectedPose> {
  const instance = await initPoseLandmarker();
  const result: PoseLandmarkerResult = instance.detect(image);

  const landmarks = result.landmarks[0];
  const worldLandmarks = result.worldLandmarks[0];

  if (!landmarks || !worldLandmarks) {
    throw new Error(
      "We couldn't find a person in that photo. Make sure you're fully in frame and well lit.",
    );
  }

  const normalise = (points: typeof landmarks): PoseLandmarks =>
    points.map((p) => ({
      x: p.x,
      y: p.y,
      z: p.z,
      // MediaPipe marks visibility optional in its types; absent means unknown,
      // and treating unknown as fully visible would defeat the quality gate.
      visibility: p.visibility ?? 0,
    }));

  return {
    landmarks: normalise(landmarks),
    worldLandmarks: normalise(worldLandmarks),
  };
}
