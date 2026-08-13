import type { AdapterContext, RetailerAdapter } from './types.js';
import type { MeasurementKey } from '../types/fit.js';
import type {
  GarmentType,
  MeasurementValue,
  SizeChart,
  SizeMeasurements,
} from '../types/product.js';
import { parseMeasurementCell } from '../extract/measurement.js';
import { parseNumericSize } from '../extract/sizes.js';

/**
 * H&M.
 *
 * H&M's JSON-LD carries no measurements, and `__NEXT_DATA__` turned out to be
 * a dead end — it holds i18n labels only. The size guide comes from a dedicated
 * endpoint the modal calls:
 *
 *   GET https://www2.hm.com/pxa/v1/{locale}/hm/sizeguide/{articleId}
 *
 * `{articleId}` is the same id colourways are grouped by, so fixing the
 * grouping bug handed us the size-guide key for free.
 *
 * ## This is a body chart, and that matters
 *
 * H&M's `introComponentItems` say "Measure your waist at the narrowest point"
 * — these describe the *wearer*. Zara's measure guide describes the *garment*
 * laid flat. Two of our three retailers sit on opposite sides of the
 * `SizeChart.basis` distinction, which is about as strong an argument as one
 * could want that modelling it explicitly, rather than picking a convention,
 * was correct. Getting it backwards inverts every verdict.
 */

const CM_PER_INCH = 2.54;

/** The shape the endpoint returns: an array of guide objects. */
export interface HmSizeGuideRow {
  /** Positional. Cell 0 is the row label; the rest align to the header row. */
  row: string[];
}

export interface HmSizeGuide {
  headline?: string;
  /** Machine-readable family + unit system, e.g. 'lowerbodyinch'. */
  sizeGuideType?: string;
  sizeGuideOneLabel?: string;
  introComponentItems?: Array<{ title?: string; description?: string }>;
  sizeGuideOne?: Array<{ sizeTableData?: HmSizeGuideRow[] }>;
}

export type HmSizeGuideResponse = HmSizeGuide[];

/** Build the size-guide URL. */
export function sizeGuideUrl(articleId: string, locale = 'en_us'): string {
  return `https://www2.hm.com/pxa/v1/${locale}/hm/sizeguide/${articleId}`;
}

/**
 * Garment family from `sizeGuideType`.
 *
 * Machine-readable, so we read it rather than guessing from the product title.
 * Values seen: `lowerbodyinch`. The `inch` suffix describes the *size labels*,
 * not the measurements — the table still carries both inch and cm rows.
 */
export function garmentTypeFromGuideType(sizeGuideType: string | undefined): GarmentType {
  if (!sizeGuideType) return 'unknown';
  const type = sizeGuideType.toLowerCase();

  if (type.includes('lowerbody')) return 'bottom';
  if (type.includes('upperbody')) return 'top';
  if (type.includes('dress')) return 'dress';
  if (type.includes('outerwear') || type.includes('jacket')) return 'outerwear';
  return 'unknown';
}

/** Row labels → our measurement keys. Only cm rows are listed, by design. */
const CM_ROW_TO_MEASUREMENT: Array<{ pattern: RegExp; key: MeasurementKey }> = [
  { pattern: /^waist\s*cm$/i, key: 'waist' },
  { pattern: /^(low\s*)?hips?\s*cm$/i, key: 'hip' },
  { pattern: /^(chest|bust)\s*cm$/i, key: 'chest' },
  { pattern: /^shoulder\s*cm$/i, key: 'shoulder' },
  { pattern: /^sleeve(\s*length)?\s*cm$/i, key: 'sleeve' },
];

/**
 * Length rows are per-inseam: `32" length cm` gives the inside-leg range for
 * every waist size, at a 32in length. Matching the row's inseam against the
 * second half of a `"32/32"` size string is what joins them.
 */
const LENGTH_ROW = /^(\d{2})"?\s*length\s*cm$/i;

/** The header row that names the size columns. */
const HEADER_ROW = /sizes?\s*in\s*inch/i;

function labelOf(row: HmSizeGuideRow): string {
  return row.row[0]?.trim() ?? '';
}

/** Column labels, e.g. `25"` → `25`. */
function parseHeaderSizes(row: HmSizeGuideRow): number[] {
  return row.row.slice(1).map((cell) => {
    const match = /(\d+)/.exec(cell);
    return match?.[1] ? Number.parseInt(match[1], 10) : Number.NaN;
  });
}

/**
 * Turn a captured size-guide response into a chart.
 *
 * @param sizes The size labels from the product page (`"32/32"`), which is what
 *   the chart must be keyed by so it joins against `Product.availableSizes`.
 *   When empty, the chart is keyed by waist alone.
 */
export function chartFromSizeGuide(
  response: HmSizeGuideResponse,
  sizes: string[] = [],
): SizeChart | null {
  const guide = response[0];
  const table = guide?.sizeGuideOne?.[0]?.sizeTableData;
  if (!guide || !table || table.length === 0) return null;

  const headerRow = table.find((row) => HEADER_ROW.test(labelOf(row)));
  if (!headerRow) return null;

  const headerSizes = parseHeaderSizes(headerRow);

  // --- Index the cm rows we understand -----------------------------------
  const byMeasurement = new Map<MeasurementKey, string[]>();
  /** inseam (inches) → that row's cells. */
  const byLength = new Map<number, string[]>();

  for (const row of table) {
    const label = labelOf(row);
    const cells = row.row.slice(1);

    const lengthMatch = LENGTH_ROW.exec(label);
    if (lengthMatch?.[1]) {
      byLength.set(Number.parseInt(lengthMatch[1], 10), cells);
      continue;
    }

    const mapped = CM_ROW_TO_MEASUREMENT.find((entry) => entry.pattern.test(label));
    // Inch rows fall through here and are never read. That is deliberate:
    // they carry vulgar fractions (`28½`) that no numeric parser should have
    // to guess at, and every value is published in cm alongside.
    if (mapped) byMeasurement.set(mapped.key, cells);
  }

  if (byMeasurement.size === 0 && byLength.size === 0) return null;

  // --- Build one row per product size ------------------------------------
  const measurements: Record<string, SizeMeasurements> = {};

  /** Read a cell for a given waist size. */
  const cellFor = (cells: string[] | undefined, waistIn: number): MeasurementValue | null => {
    if (!cells) return null;
    const column = headerSizes.indexOf(waistIn);
    if (column < 0) return null;
    const cell = cells[column];
    return cell ? parseMeasurementCell(cell) : null;
  };

  const targets: Array<{ label: string; waistIn: number; inseamIn: number | null }> =
    sizes.length > 0
      ? sizes.flatMap((label) => {
          const parsed = parseNumericSize(label);
          return parsed ? [{ label, waistIn: parsed.waistIn, inseamIn: parsed.inseamIn }] : [];
        })
      : headerSizes
          .filter((size) => Number.isFinite(size))
          .map((size) => ({ label: `${size}"`, waistIn: size, inseamIn: null }));

  for (const target of targets) {
    const row: SizeMeasurements = {};

    for (const [key, cells] of byMeasurement) {
      const value = cellFor(cells, target.waistIn);
      if (value !== null) row[key] = value;
    }

    // Join the length rows on the size label's inseam. Falling back to the
    // regular 32" length matches H&M's own note that an unlabelled length
    // means regular.
    const inseam = target.inseamIn ?? 32;
    const lengthCells = byLength.get(inseam) ?? byLength.get(32);
    const inseamValue = cellFor(lengthCells, target.waistIn);
    if (inseamValue !== null) row.inseam = inseamValue;

    if (Object.keys(row).length > 0) measurements[target.label] = row;
  }

  if (Object.keys(measurements).length === 0) return null;

  return {
    garmentType: garmentTypeFromGuideType(guide.sizeGuideType),
    unit: 'cm',
    // Read from the guide's own copy, not inferred: "Measure your waist at the
    // narrowest point" describes a person, not a garment.
    basis: 'body',
    source: 'adapter',
    retailerId: 'hm',
    measurements,
  };
}

/** True when the guide's own intro text describes measuring a person. */
export function looksLikeBodyChart(guide: HmSizeGuide): boolean {
  const text = (guide.introComponentItems ?? [])
    .map((item) => `${item.title ?? ''} ${item.description ?? ''}`)
    .join(' ')
    .toLowerCase();

  return /measure your|around the fullest|at the narrowest/.test(text);
}

export const hmAdapter: RetailerAdapter = {
  id: 'hm',
  name: 'H&M',
  hostnames: ['hm.com', 'www2.hm.com'],

  /**
   * Fetch the size guide.
   *
   * Same-origin from the content script for the same reason as Zara: it is
   * H&M's own endpoint on H&M's own page, and the backend has no session for it.
   */
  async fetchSizeChart(context: AdapterContext): Promise<SizeChart | null> {
    const selected = context.product.colorways.find(
      (c) => c.key === context.product.selectedColorwayKey,
    );
    const articleId = selected?.articleId ?? context.product.colorways[0]?.articleId;

    if (!articleId) {
      console.warn('[slip/hm] No article id on the product; cannot fetch the size guide.');
      return null;
    }

    let response: Response;
    try {
      response = await fetch(sizeGuideUrl(articleId), {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
    } catch (e) {
      console.warn('[slip/hm] size guide request failed:', e);
      return null;
    }

    if (!response.ok) {
      console.warn(`[slip/hm] size guide returned HTTP ${response.status}`);
      return null;
    }

    let body: HmSizeGuideResponse;
    try {
      body = (await response.json()) as HmSizeGuideResponse;
    } catch {
      console.warn('[slip/hm] size guide returned unparseable JSON');
      return null;
    }

    const guide = body[0];
    if (guide && !looksLikeBodyChart(guide)) {
      // Loud, because basis is the one field that can invert a verdict. If H&M
      // ever ships a garment chart through this endpoint we want to know
      // before it silently reads as a body chart.
      console.warn(
        '[slip/hm] Size guide intro text does not read as body measurements; ' +
          'basis: "body" may be wrong for this product.',
      );
    }

    return chartFromSizeGuide(body, context.product.availableSizes);
  },
};

/** Exported for tests: inches → centimetres, for nominal size labels. */
export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH;
}
