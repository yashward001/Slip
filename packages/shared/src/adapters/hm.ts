import type { RetailerAdapter } from './types.js';
import type { MeasurementKey } from '../types/fit.js';
import type { SizeChart, SizeMeasurements } from '../types/product.js';
import { guessGarmentType } from '../extract/sizes.js';

/**
 * H&M.
 *
 * H&M's JSON-LD carries no measurements — the size guide is a client-rendered
 * modal. In preference order we look for the underlying data in
 * `__NEXT_DATA__`, then the rendered modal DOM.
 *
 * ## What this adapter will not do
 *
 * If neither source yields a chart it returns `null`, which routes the page to
 * the LLM fallback. It never synthesises a chart from the size labels alone
 * and calls it scraped — a fabricated chart would produce confident fit
 * verdicts backed by nothing.
 *
 * That is separate from numeric-size parsing, which is not fabrication: for
 * H&M's jeans, `"32/32"` genuinely *is* the waist and inseam in inches. Tier 1
 * already derives a chart from those labels with
 * `source: 'derived-from-size-label'`, which is honestly labelled and, for
 * denim, better evidence than the modal would have been.
 *
 * ## Status of the `__NEXT_DATA__` path
 *
 * The page is known to carry the data, but the exact key path was not captured,
 * so `findMeasurementTable` walks the tree looking for the shape rather than
 * indexing a path we would be guessing at. When a real payload is captured,
 * replace the search with a direct path — it will be faster and stricter.
 */

/** Row shapes H&M might plausibly publish, matched structurally. */
interface CandidateRow {
  size?: unknown;
  sizeCode?: unknown;
  name?: unknown;
  label?: unknown;
  measurements?: unknown;
  measures?: unknown;
  values?: unknown;
  [key: string]: unknown;
}

/** Label keys that could name a size row. */
const SIZE_LABEL_KEYS = ['size', 'sizeCode', 'name', 'label', 'sizeName'];

/** Measurement names H&M is likely to use, mapped to ours. */
const MEASUREMENT_ALIASES: Record<string, MeasurementKey> = {
  chest: 'chest',
  bust: 'chest',
  chestwidth: 'chest',
  waist: 'waist',
  waistwidth: 'waist',
  hip: 'hip',
  hips: 'hip',
  hipwidth: 'hip',
  shoulder: 'shoulder',
  shoulderwidth: 'shoulder',
  backwidth: 'shoulder',
  length: 'length',
  garmentlength: 'length',
  backlength: 'length',
  inseam: 'inseam',
  insideleg: 'inseam',
  inleg: 'inseam',
  sleeve: 'sleeve',
  sleevelength: 'sleeve',
  armlength: 'sleeve',
};

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[\s_-]/g, '');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Coerce a published value to a number, tolerating `"81 cm"` and `"81,5"`. */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  const match = /-?\d+(?:[.,]\d+)?/.exec(value);
  if (!match) return null;

  const parsed = Number.parseFloat(match[0].replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

/** Pull a measurement row out of whatever container shape holds it. */
function measurementsFrom(row: CandidateRow): SizeMeasurements {
  const out: SizeMeasurements = {};

  const containers: unknown[] = [row.measurements, row.measures, row.values, row];

  for (const container of containers) {
    if (!isObject(container)) continue;

    for (const [key, value] of Object.entries(container)) {
      const mapped = MEASUREMENT_ALIASES[normaliseKey(key)];
      if (!mapped || out[mapped] !== undefined) continue;

      const numeric = toNumber(value);
      if (numeric !== null) out[mapped] = numeric;
    }
  }

  return out;
}

/** The size label for a row, whichever key names it. */
function labelFrom(row: CandidateRow): string | null {
  for (const key of SIZE_LABEL_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return null;
}

/**
 * Walk a parsed `__NEXT_DATA__` tree for an array that looks like a size chart:
 * several entries, each with a size label and at least one recognised
 * measurement.
 *
 * Structural rather than path-based because the real key path was not
 * captured. Requires ≥2 rows so a single stray object cannot masquerade as a
 * chart.
 */
export function findMeasurementTable(
  root: unknown,
  maxDepth = 8,
): Record<string, SizeMeasurements> | null {
  const queue: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 0 }];

  while (queue.length > 0) {
    const { node, depth } = queue.shift()!;
    if (depth > maxDepth || node === null || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      const rows: Record<string, SizeMeasurements> = {};

      for (const entry of node) {
        if (!isObject(entry)) continue;
        const label = labelFrom(entry as CandidateRow);
        if (!label) continue;

        const measurements = measurementsFrom(entry as CandidateRow);
        if (Object.keys(measurements).length > 0) rows[label] = measurements;
      }

      if (Object.keys(rows).length >= 2) return rows;

      for (const entry of node) queue.push({ node: entry, depth: depth + 1 });
      continue;
    }

    for (const value of Object.values(node)) queue.push({ node: value, depth: depth + 1 });
  }

  return null;
}

/** Parse the `__NEXT_DATA__` script, if present. */
export function parseNextData(doc: Document): unknown {
  const script = doc.querySelector('script#__NEXT_DATA__');
  const text = script?.textContent?.trim();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Last resort: read a size table already rendered into the DOM.
 *
 * Only fires if the user has opened the size-guide modal, so it will usually
 * find nothing. Kept because when it does fire the data is exact.
 */
export function chartFromRenderedTable(doc: Document): Record<string, SizeMeasurements> | null {
  const tables = doc.querySelectorAll('table');

  for (const table of Array.from(tables)) {
    const headerCells = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
    if (headerCells.length < 2) continue;

    // Column 0 is the size label; the rest name measurements.
    const columns = headerCells.map(
      (cell) => MEASUREMENT_ALIASES[normaliseKey(cell.textContent ?? '')],
    );
    if (!columns.slice(1).some(Boolean)) continue;

    const rows: Record<string, SizeMeasurements> = {};

    for (const tr of Array.from(table.querySelectorAll('tbody tr'))) {
      const cells = Array.from(tr.querySelectorAll('td, th'));
      const label = cells[0]?.textContent?.trim();
      if (!label) continue;

      const measurements: SizeMeasurements = {};
      for (let i = 1; i < cells.length; i++) {
        const key = columns[i];
        if (!key) continue;
        const value = toNumber(cells[i]?.textContent ?? '');
        if (value !== null) measurements[key] = value;
      }

      if (Object.keys(measurements).length > 0) rows[label] = measurements;
    }

    if (Object.keys(rows).length >= 2) return rows;
  }

  return null;
}

export const hmAdapter: RetailerAdapter = {
  id: 'hm',
  name: 'H&M',
  hostnames: ['hm.com', 'www2.hm.com'],

  extractSizeChart(doc: Document): SizeChart | null {
    const title = doc.querySelector('h1')?.textContent?.trim() ?? '';
    const garmentType = guessGarmentType(title);

    const measurements = findMeasurementTable(parseNextData(doc)) ?? chartFromRenderedTable(doc);

    if (!measurements) return null;

    return {
      garmentType,
      // H&M publishes cm in every market we target. If an inches-only market
      // turns up this must read the unit rather than assume — a silent 2.54x
      // error would look plausible and be badly wrong.
      unit: 'cm',
      // H&M publishes both body and garment charts depending on the product
      // line, and neither `__NEXT_DATA__` nor the rendered table reliably says
      // which. 'unknown' is the honest answer: it costs confidence and shows a
      // caveat, where a guess could invert the verdict outright.
      basis: 'unknown',
      source: 'adapter',
      measurements,
    };
  },
};
