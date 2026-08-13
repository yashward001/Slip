import type { MeasurementRange, MeasurementValue } from '../types/product.js';

/**
 * Measurement values that may be a scalar or a range.
 *
 * H&M publishes body measurements as intervals — `"73-75"` cm of waist for a
 * 28" size — and that interval is real information, not noise. Collapsing it
 * to a midpoint at parse time would throw away exactly the signal that tells
 * the fit engine how sure it can be: a body sitting inside the interval fits
 * that size on any reading, while one near the edge does not.
 *
 * So ranges survive all the way into `estimateFit`, which reasons over the
 * interval and only degrades to a midpoint for display.
 */

export function isRange(value: MeasurementValue): value is MeasurementRange {
  return typeof value === 'object' && value !== null;
}

/** Lower bound of a value, or the value itself if scalar. */
export function minOf(value: MeasurementValue): number {
  return isRange(value) ? value.min : value;
}

/** Upper bound of a value, or the value itself if scalar. */
export function maxOf(value: MeasurementValue): number {
  return isRange(value) ? value.max : value;
}

/** Midpoint. For display and for the single number a UI wants to show. */
export function midpointOf(value: MeasurementValue): number {
  return isRange(value) ? (value.min + value.max) / 2 : value;
}

/** Apply a scale factor, preserving range-ness. */
export function scaleValue(value: MeasurementValue, factor: number): MeasurementValue {
  return isRange(value) ? { min: value.min * factor, max: value.max * factor } : value * factor;
}

/**
 * Parse a published measurement cell.
 *
 * Handles `"73-75"` (range), `"81"` (scalar), `"81,5"` (comma decimal), and
 * trailing units. Returns null for anything unparseable rather than guessing —
 * a fabricated measurement is worse than a missing one.
 *
 * Deliberately does NOT handle vulgar fractions (`28½`). Those appear only in
 * H&M's inch rows, and every chart we read is taken from its cm row, so a
 * fraction reaching this function means we are reading the wrong row.
 */
export function parseMeasurementCell(raw: string): MeasurementValue | null {
  const text = raw.trim();
  if (!text) return null;

  // Range: "73-75", "100-104". The hyphen is a separator, not a minus sign —
  // no body measurement is negative.
  const range = /^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)/.exec(text);
  if (range?.[1] && range[2]) {
    const min = Number.parseFloat(range[1].replace(',', '.'));
    const max = Number.parseFloat(range[2].replace(',', '.'));
    if (Number.isFinite(min) && Number.isFinite(max)) {
      // Tolerate a reversed pair rather than emitting an inverted interval.
      return min <= max ? { min, max } : { min: max, max: min };
    }
  }

  const scalar = /^(\d+(?:[.,]\d+)?)/.exec(text);
  if (scalar?.[1]) {
    const value = Number.parseFloat(scalar[1].replace(',', '.'));
    if (Number.isFinite(value)) return value;
  }

  return null;
}

/** Format for display, e.g. `73–75 cm` or `81 cm`. */
export function formatMeasurement(value: MeasurementValue, unit = 'cm'): string {
  return isRange(value)
    ? `${round(value.min)}–${round(value.max)} ${unit}`
    : `${round(value)} ${unit}`;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
