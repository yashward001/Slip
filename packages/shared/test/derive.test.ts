import { describe, expect, it } from 'vitest';
import { LM, PoseQualityError, deriveMeasurements } from '../src/fit/index.js';
import type { PoseWorldLandmarks } from '../src/types/pose.js';

/**
 * `deriveMeasurements` is the whole fit engine's foundation and had no tests.
 *
 * The gap surfaced as a real failure: a scan was rejected with "Some body
 * landmarks are not clearly visible", and nothing pinned which landmarks the
 * gate required or that ankles were among them. Everything downstream — every
 * fit verdict — is scaled by the crown-to-ankle span computed here.
 */

/** A plausible standing adult, metric and hip-centred, as MediaPipe emits. */
function standingPose(): PoseWorldLandmarks {
  const p: PoseWorldLandmarks = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 0.95,
  }));

  const set = (i: number, x: number, y: number) => {
    p[i] = { x, y, z: 0, visibility: 0.95 };
  };

  // y grows downward; hips sit at the origin.
  set(LM.NOSE, 0, -0.7);
  set(LM.LEFT_SHOULDER, 0.2, -0.51);
  set(LM.RIGHT_SHOULDER, -0.2, -0.51);
  set(LM.LEFT_ELBOW, 0.24, -0.24);
  set(LM.RIGHT_ELBOW, -0.24, -0.24);
  set(LM.LEFT_WRIST, 0.26, 0.02);
  set(LM.RIGHT_WRIST, -0.26, 0.02);
  set(LM.LEFT_HIP, 0.13, 0);
  set(LM.RIGHT_HIP, -0.13, 0);
  set(LM.LEFT_KNEE, 0.13, 0.45);
  set(LM.RIGHT_KNEE, -0.13, 0.45);
  set(LM.LEFT_ANKLE, 0.13, 0.89);
  set(LM.RIGHT_ANKLE, -0.13, 0.89);
  set(LM.LEFT_HEEL, 0.13, 0.92);
  set(LM.RIGHT_HEEL, -0.13, 0.92);
  set(LM.LEFT_FOOT_INDEX, 0.15, 0.93);
  set(LM.RIGHT_FOOT_INDEX, -0.15, 0.93);

  return p;
}

/** Drop a landmark below the visibility threshold without moving it. */
function occlude(pose: PoseWorldLandmarks, ...indices: number[]): PoseWorldLandmarks {
  const copy = pose.map((point) => ({ ...point }));
  for (const i of indices) copy[i] = { ...copy[i]!, visibility: 0.1 };
  return copy;
}

describe('deriveMeasurements — the quality gate', () => {
  it('accepts a clean standing pose', () => {
    const m = deriveMeasurements(standingPose(), 178);

    // Sanity, not precision: these come from ease constants still being tuned
    // against real garments, so the test pins plausibility and not values.
    expect(m.chestCm).toBeGreaterThan(60);
    expect(m.chestCm).toBeLessThan(160);
    expect(m.waistCm).toBeGreaterThan(50);
    expect(m.hipCm).toBeGreaterThan(50);
    expect(m.inseamCm).toBeGreaterThan(50);
    expect(m.shoulderWidthCm).toBeGreaterThan(20);
    for (const value of Object.values(m)) expect(Number.isFinite(value)).toBe(true);
  });

  /**
   * The exact failure a real user hit: standing too close crops the feet.
   *
   * Ankles are required because height is anchored crown-to-ground, so this
   * cannot be relaxed without breaking the scale factor everything else uses.
   */
  it('rejects a pose with the ankles cropped, and says which joints failed', () => {
    const cropped = occlude(standingPose(), LM.LEFT_ANKLE, LM.RIGHT_ANKLE);

    expect(() => deriveMeasurements(cropped, 178)).toThrow(PoseQualityError);
    try {
      deriveMeasurements(cropped, 178);
    } catch (e) {
      // The indices are what lets the scan page say "your feet are out of
      // frame" instead of "some landmarks are not clearly visible".
      expect((e as PoseQualityError).missingLandmarks).toContain(LM.LEFT_ANKLE);
      expect((e as PoseQualityError).missingLandmarks).toContain(LM.RIGHT_ANKLE);
    }
  });

  it('rejects occluded hips and shoulders too', () => {
    expect(() => deriveMeasurements(occlude(standingPose(), LM.LEFT_HIP), 178)).toThrow(
      PoseQualityError,
    );
    expect(() => deriveMeasurements(occlude(standingPose(), LM.RIGHT_SHOULDER), 178)).toThrow(
      PoseQualityError,
    );
  });

  it('ignores landmarks it does not require', () => {
    // Wrists are used for arm length but are not part of the gate — a hand out
    // of frame should not cost someone the whole scan.
    expect(() => deriveMeasurements(occlude(standingPose(), LM.LEFT_WRIST), 178)).not.toThrow();
  });

  it('refuses an implausible height rather than scaling by it', () => {
    expect(() => deriveMeasurements(standingPose(), 20)).toThrow(PoseQualityError);
    expect(() => deriveMeasurements(standingPose(), 400)).toThrow(PoseQualityError);
  });

  it('refuses a truncated landmark array', () => {
    expect(() => deriveMeasurements(standingPose().slice(0, 20), 178)).toThrow(PoseQualityError);
  });

  /** Height is the one real input; everything else is scaled by it. */
  it('scales linearly with the entered height', () => {
    const short = deriveMeasurements(standingPose(), 150);
    const tall = deriveMeasurements(standingPose(), 200);

    expect(tall.inseamCm / short.inseamCm).toBeCloseTo(200 / 150, 5);
    expect(tall.shoulderWidthCm / short.shoulderWidthCm).toBeCloseTo(200 / 150, 5);
  });
});
