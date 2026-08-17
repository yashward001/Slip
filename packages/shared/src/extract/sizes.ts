import type { GarmentType, SizeChart, SizeMeasurements } from '../types/product.js';

/**
 * Numeric size labels.
 *
 * A label like `"32/32"` is not an opaque token — it is waist and inseam in
 * inches, which is *better* fit input than any size chart. It states the
 * garment's intended body measurements directly, per size, with no chart to
 * scrape, no modal to open, and no basis ambiguity to resolve.
 *
 * For denim this beats a chart outright, so it runs even when a chart exists.
 */

const CM_PER_INCH = 2.54;

/** Plausible bounds for denim sizing, used to reject false positives. */
const MIN_WAIST_IN = 20;
const MAX_WAIST_IN = 60;
const MIN_INSEAM_IN = 24;
const MAX_INSEAM_IN = 40;

export interface NumericSize {
  waistIn: number;
  /** Null when the label states a waist only, e.g. Zara's `"28 (US 28)"`. */
  inseamIn: number | null;
  /** The label exactly as the retailer wrote it, for display. */
  raw: string;
}

/**
 * Parse a numeric size label.
 *
 * Two shapes in the wild, both handled:
 *
 *   - **waist/inseam** — H&M's `"32/32"`, plus `32x32`, `W32 L32`, `32-32`.
 *   - **waist only** — Zara's `"28 (US 28)"`, and bare `"32"`.
 *
 * Values outside plausible denim ranges are rejected, so a fractional size
 * label like `"1/2"` does not silently become a 1-inch waist.
 *
 * @returns null when the label carries no usable waist measurement.
 */
export function parseNumericSize(label: string): NumericSize | null {
  const raw = label.trim();
  const normalised = raw.toLowerCase().replace(/\s+/g, '');

  // 32/32 · 32x32 · w32l32 · 32-32
  const pair = /^w?(\d{2})(?:\/|x|-|l)(\d{2})$/.exec(normalised);
  if (pair?.[1] && pair[2]) {
    const waistIn = Number.parseInt(pair[1], 10);
    const inseamIn = Number.parseInt(pair[2], 10);

    if (waistIn < MIN_WAIST_IN || waistIn > MAX_WAIST_IN) return null;
    if (inseamIn < MIN_INSEAM_IN || inseamIn > MAX_INSEAM_IN) return null;

    return { waistIn, inseamIn, raw };
  }

  // 28 (US 28) · 28 (EU 40) · 28
  const single = /^w?(\d{2})(?:\((?:us|eu|uk)?\d*\))?$/.exec(normalised);
  if (single?.[1]) {
    const waistIn = Number.parseInt(single[1], 10);
    if (waistIn < MIN_WAIST_IN || waistIn > MAX_WAIST_IN) return null;
    return { waistIn, inseamIn: null, raw };
  }

  return null;
}

/** Whether a set of size labels is numeric waist/inseam sizing. */
export function isNumericSizing(sizes: string[]): boolean {
  if (sizes.length === 0) return false;
  const parsed = sizes.filter((size) => parseNumericSize(size) !== null);
  // A majority, not all — retailers sometimes mix in an odd label.
  return parsed.length >= Math.ceil(sizes.length / 2);
}

/**
 * Build a size chart from waist/inseam labels alone.
 *
 * `basis: 'body'` is correct and not a guess: denim W/L sizing names the body
 * waist the garment is cut for, and the inside-leg length it is finished to.
 * Both are directly comparable to the user's derived measurements, which is
 * why this is stronger evidence than a scraped chart of ambiguous basis.
 *
 * ## Why the garment type is required
 *
 * A bare number on a label means waist-in-inches only for bottoms. European
 * tailoring numbers jackets 44–56, and those are neither inches nor waists —
 * they overlap the plausible denim range exactly, so no range check can tell
 * them apart.
 *
 * Read as inches, a Zara blazer's "44" became a 112cm waist and every size
 * from 44 to 56 came back `too_large`, one of them claiming 43cm more room
 * than the cut usually has. Confidently wrong, on a garment nobody would
 * describe that way. The label shape cannot distinguish these; only the
 * garment can.
 *
 * Anything that is not clearly a bottom gets no chart. A missing verdict is
 * recoverable and a wrong one is not.
 *
 * @returns null when the labels are not numeric sizing, or the garment is not
 *   bottoms.
 */
export function sizeChartFromNumericSizes(
  sizes: string[],
  garmentType: GarmentType,
): SizeChart | null {
  if (garmentType !== 'bottom') return null;
  if (!isNumericSizing(sizes)) return null;

  const measurements: Record<string, SizeMeasurements> = {};

  for (const size of sizes) {
    const parsed = parseNumericSize(size);
    if (!parsed) continue;

    measurements[size] = {
      waist: parsed.waistIn * CM_PER_INCH,
      // Absent for waist-only labels like Zara's "28 (US 28)".
      ...(parsed.inseamIn !== null ? { inseam: parsed.inseamIn * CM_PER_INCH } : {}),
    };
  }

  if (Object.keys(measurements).length === 0) return null;

  return {
    garmentType: 'bottom',
    // Already converted, so the chart is stated in cm regardless of the
    // label's own units. One convention everywhere.
    unit: 'cm',
    basis: 'body',
    source: 'derived-from-size-label',
    measurements,
  };
}

/**
 * Guess garment type from the product title.
 *
 * Only used when nothing better is available — `garmentType` drives which ease
 * band applies, and a wrong band skews every verdict, so this deliberately
 * returns 'unknown' rather than reaching. 'unknown' has a wide, hedged band;
 * a confidently wrong 'top' does not.
 */
export function guessGarmentType(title: string): SizeChart['garmentType'] {
  const text = title.toLowerCase();

  if (/\b(jean|trouser|pant|chino|short|legging|skirt|jogger)/.test(text)) return 'bottom';
  if (/\b(dress|gown|jumpsuit)/.test(text)) return 'dress';
  if (/\b(coat|jacket|parka|blazer|puffer|anorak|overcoat)/.test(text)) return 'outerwear';
  if (
    /\b(shirt|tee|t-shirt|top|blouse|sweater|jumper|hoodie|sweatshirt|cardigan|vest|polo)/.test(
      text,
    )
  ) {
    return 'top';
  }

  return 'unknown';
}
