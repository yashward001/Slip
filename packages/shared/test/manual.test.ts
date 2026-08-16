import { describe, expect, it } from 'vitest';
import { ManualMeasurementError, measurementsFromManual } from '../src/fit/manual.js';
import { estimateFit } from '../src/fit/estimate.js';
import type { SizeChart } from '../src/types/product.js';

/**
 * Typed measurements are the camera-free onboarding path.
 *
 * Chrome will not show a permission prompt over a side panel, so the scan
 * cannot run there. These tests pin the two claims the feature rests on: that
 * what the user types is used verbatim, and that only the fields they omitted
 * are inferred.
 */

const TAPED = { heightCm: 178, chestCm: 96, waistCm: 82, hipCm: 99 };

describe('measurementsFromManual', () => {
  it('uses the typed circumferences exactly, without re-modelling them', () => {
    const { measurements } = measurementsFromManual(TAPED);

    // The scan turns landmark widths into ellipse circumferences. A tape
    // measurement must survive untouched — adjusting it would be inventing
    // error where there was none.
    expect(measurements.chestCm).toBe(96);
    expect(measurements.waistCm).toBe(82);
    expect(measurements.hipCm).toBe(99);
  });

  it('reports exactly which fields it had to infer', () => {
    const { estimatedFields } = measurementsFromManual(TAPED);

    expect(estimatedFields).toContain('shoulderWidthCm');
    expect(estimatedFields).toContain('inseamCm');
    expect(estimatedFields).toContain('armLengthCm');
    expect(estimatedFields).toContain('torsoLengthCm');
    // Never the taped ones.
    expect(estimatedFields).not.toContain('chestCm');
    expect(estimatedFields).not.toContain('waistCm');
    expect(estimatedFields).not.toContain('hipCm');
  });

  it('stops inferring a field once the user supplies it', () => {
    const { measurements, estimatedFields } = measurementsFromManual({
      ...TAPED,
      inseamCm: 81,
      shoulderWidthCm: 45,
    });

    expect(measurements.inseamCm).toBe(81);
    expect(measurements.shoulderWidthCm).toBe(45);
    expect(estimatedFields).not.toContain('inseamCm');
    expect(estimatedFields).not.toContain('shoulderWidthCm');
    // Still inferred — not supplied.
    expect(estimatedFields).toContain('armLengthCm');
  });

  it('scales inferred fields with height', () => {
    const short = measurementsFromManual({ ...TAPED, heightCm: 150 }).measurements;
    const tall = measurementsFromManual({ ...TAPED, heightCm: 200 }).measurements;

    expect(tall.inseamCm).toBeGreaterThan(short.inseamCm);
    // The taped values must not drift with height.
    expect(tall.chestCm).toBe(short.chestCm);
  });

  it('rejects typos rather than storing them', () => {
    // A waist of 8cm is a dropped digit, not an unusual body.
    expect(() => measurementsFromManual({ ...TAPED, waistCm: 8 })).toThrow(ManualMeasurementError);
    expect(() => measurementsFromManual({ ...TAPED, chestCm: 960 })).toThrow(
      ManualMeasurementError,
    );
    expect(() => measurementsFromManual({ ...TAPED, heightCm: 12 })).toThrow(
      ManualMeasurementError,
    );
  });

  it('names the offending field so the form can point at it', () => {
    try {
      measurementsFromManual({ ...TAPED, hipCm: 5 });
      expect.unreachable('should have thrown');
    } catch (e) {
      expect((e as ManualMeasurementError).field).toBe('hipCm');
    }
  });
});

describe('estimateFit — taped measurements skip the approximation caveat', () => {
  const chart: SizeChart = {
    garmentType: 'top',
    unit: 'cm',
    basis: 'body',
    source: 'adapter',
    measurements: { M: { chest: 100 } },
  };

  it('warns about estimated circumferences for a scanned body', () => {
    const scanned = estimateFit(measurementsFromManual(TAPED).measurements, chart, 'M', {});
    expect(scanned.caveats).toContain('relies_on_estimated_circumference');
  });

  /**
   * The caveat exists because the scan models circumferences from landmark
   * widths. A tape measure has no such approximation, so carrying the warning —
   * and its confidence penalty — would understate a verdict built on better
   * data than the scan produces.
   */
  it('drops the caveat, and the penalty, when they were taped', () => {
    const scanned = estimateFit(measurementsFromManual(TAPED).measurements, chart, 'M', {});
    const taped = estimateFit(measurementsFromManual(TAPED).measurements, chart, 'M', {
      circumferencesAreMeasured: true,
    });

    expect(taped.caveats).not.toContain('relies_on_estimated_circumference');
    expect(taped.confidence).toBeGreaterThan(scanned.confidence);
    // Same body, same chart — only the trust in the input changed.
    expect(taped.verdict).toBe(scanned.verdict);
  });
});
