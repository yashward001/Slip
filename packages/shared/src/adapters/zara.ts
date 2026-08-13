import type { AdapterContext, RetailerAdapter } from './types.js';
import type { MeasurementKey } from '../types/fit.js';
import type { SizeChart, SizeMeasurements } from '../types/product.js';
import { guessGarmentType } from '../extract/sizes.js';

/**
 * Zara.
 *
 * Zara serves real per-size garment measurements from a REST endpoint, which
 * makes it the best-instrumented retailer we support — no DOM scraping, no
 * modal to open, and, crucially, **no ambiguity about measurement basis**.
 *
 * The response carries two separate fields:
 *
 *   sizeGuideInfo    → body measurements   → basis: 'body'
 *   measureGuideInfo → flat garment        → basis: 'garment'
 *
 * That is the same distinction `SizeChart.basis` models, stated structurally by
 * the retailer. Because it is structural, we read it and never infer basis from
 * the numbers — inferring is precisely the mistake that inverts fit verdicts.
 */

/** Zara's own page globals, read from the content script's page context. */
interface ZaraViewPayload {
  product?: {
    id?: number | string;
    detail?: { colors?: Array<{ id?: string; productId?: number | string }> };
    extraInfo?: Record<string, unknown>;
  };
  store?: { id?: number | string };
  analyticsData?: { storeId?: number | string };
}

interface ZaraDimension {
  unitId?: string;
  value?: string;
}

interface ZaraMeasure {
  zoneId?: string;
  tableTitleZone?: string;
  dimensions?: ZaraDimension[];
}

interface ZaraSize {
  id?: string;
  name?: string;
  measures?: ZaraMeasure[];
}

interface ZaraGuide {
  name?: string;
  sizes?: ZaraSize[];
}

export interface ZaraMeasureGuideResponse {
  /** Body-measurement chart. Null when the product has none. */
  sizeGuideInfo?: ZaraGuide | null;
  /** Flat-garment chart. Null when the product has none. */
  measureGuideInfo?: ZaraGuide | null;
}

/**
 * `tableTitleZone` → our measurement key.
 *
 * Keyed off `tableTitleZone` and never `zoneId`: the zone letters are
 * positional (A, B, C…) and mean different things on a top than on a pair of
 * trousers, so keying off them would silently mismap every garment family
 * except the one they were read from.
 *
 * The tops rows are observed. The bottoms rows are informed guesses at Zara's
 * naming convention and are marked as such — an unmapped zone is logged rather
 * than dropped, so the first pair of trousers we see tells us the real names.
 */
const ZONE_TO_MEASUREMENT: Record<string, MeasurementKey | null> = {
  // --- Observed on tops ---
  'zone-name-chest': 'chest',
  'zone-name-front-length': 'length',
  'zone-name-sleeve-length': 'sleeve',
  'zone-name-back-width': 'shoulder',
  // Arm width has no counterpart in our body model; explicitly ignored rather
  // than left unmapped, so it does not show up in the unknown-zone warning.
  'zone-name-arm-width': null,

  // --- Unverified: expected names for bottoms ---
  'zone-name-waist': 'waist',
  'zone-name-hip': 'hip',
  'zone-name-inside-leg': 'inseam',
  'zone-name-inseam': 'inseam',
  'zone-name-total-length': 'length',
  'zone-name-leg-opening': null,
  'zone-name-rise': null,
};

/**
 * Measurements published as a flat half-width that must be doubled to become a
 * body-comparable circumference.
 *
 * Only girth measures. Back width, sleeve length and front length are already
 * full linear measurements — doubling those would be worse than not doubling
 * at all, so this is deliberately a per-measurement set rather than a flag.
 *
 * Confirmed by the numbers: chest reads S 56.0 / M 58.0 / L 60.0 / XL 62.0 cm,
 * about half a body chest circumference.
 */
const DOUBLED_WHEN_FLAT: ReadonlySet<MeasurementKey> = new Set<MeasurementKey>([
  'chest',
  'waist',
  'hip',
]);

/** US store. Used only when the page globals cannot be read. */
const FALLBACK_STORE_ID = '11719';

/** Read a page global. Content scripts see the page's `window`. */
function viewPayload(): ZaraViewPayload | null {
  const zara = (globalThis as { zara?: { viewPayload?: ZaraViewPayload } }).zara;
  return zara?.viewPayload ?? null;
}

/**
 * Store id, derived rather than hardcoded.
 *
 * Hardcoding would silently pin every user to the US catalogue and produce
 * measurements for the wrong regional sizing.
 */
export function resolveStoreId(payload: ZaraViewPayload | null): {
  storeId: string;
  derived: boolean;
} {
  const fromStore = payload?.store?.id ?? payload?.analyticsData?.storeId;
  if (fromStore != null) return { storeId: String(fromStore), derived: true };
  return { storeId: FALLBACK_STORE_ID, derived: false };
}

/**
 * Colour-level product id.
 *
 * Three sources, most reliable first: the page global, the `?v1=` query param,
 * and the prefix of a variant SKU (`550329804-422-2`). All three refer to the
 * same colour-level id.
 */
export function resolveProductId(
  payload: ZaraViewPayload | null,
  url: string,
  skus: string[] = [],
): string | null {
  const fromPayload = payload?.product?.id;
  if (fromPayload != null) return String(fromPayload);

  try {
    const v1 = new URL(url).searchParams.get('v1');
    if (v1 && /^\d+$/.test(v1)) return v1;
  } catch {
    // Unparseable URL — fall through to the SKU prefix.
  }

  for (const sku of skus) {
    const prefix = sku.split('-')[0];
    if (prefix && /^\d{6,}$/.test(prefix)) return prefix;
  }

  return null;
}

/** Read the cm value from a measure's dimensions. */
function centimetresOf(measure: ZaraMeasure): number | null {
  // Both cm and in are always published, so we read cm and never convert —
  // a conversion we perform is a rounding error we own.
  const cm = measure.dimensions?.find((d) => d.unitId === 'cm');
  if (!cm?.value) return null;

  const value = Number.parseFloat(cm.value);
  return Number.isFinite(value) ? value : null;
}

/** Convert one Zara guide into our chart shape. */
export function chartFromGuide(
  guide: ZaraGuide,
  basis: 'body' | 'garment',
  garmentType: SizeChart['garmentType'],
  onUnknownZone?: (zone: string) => void,
): SizeChart | null {
  const measurements: Record<string, SizeMeasurements> = {};

  for (const size of guide.sizes ?? []) {
    const label = size.name?.trim();
    if (!label) continue;

    const row: SizeMeasurements = {};

    for (const measure of size.measures ?? []) {
      const zone = measure.tableTitleZone;
      if (!zone) continue;

      if (!(zone in ZONE_TO_MEASUREMENT)) {
        onUnknownZone?.(zone);
        continue;
      }

      const key = ZONE_TO_MEASUREMENT[zone];
      // Explicit null means "known zone, no body counterpart" — skip quietly.
      if (!key) continue;

      const cm = centimetresOf(measure);
      if (cm === null) continue;

      // A flat chart publishes girths as half-widths. Double them here so the
      // chart leaves this function in one convention: circumferences.
      row[key] = basis === 'garment' && DOUBLED_WHEN_FLAT.has(key) ? cm * 2 : cm;
    }

    if (Object.keys(row).length > 0) measurements[label] = row;
  }

  if (Object.keys(measurements).length === 0) return null;

  return { garmentType, unit: 'cm', basis, source: 'adapter', measurements };
}

/**
 * Choose between the two charts Zara may publish.
 *
 * Garment wins when both exist: a flat measurement is a physical fact about
 * the cloth, whereas a body chart already has the retailer's own ease opinion
 * baked in. `'unknown'` only when neither field is present — never inferred.
 */
export function chartFromMeasureGuide(
  response: ZaraMeasureGuideResponse,
  garmentType: SizeChart['garmentType'],
  onUnknownZone?: (zone: string) => void,
): SizeChart | null {
  if (response.measureGuideInfo) {
    const chart = chartFromGuide(response.measureGuideInfo, 'garment', garmentType, onUnknownZone);
    if (chart) return chart;
  }

  if (response.sizeGuideInfo) {
    const chart = chartFromGuide(response.sizeGuideInfo, 'body', garmentType, onUnknownZone);
    if (chart) return chart;
  }

  return null;
}

/** Build the measure-guide URL. */
export function measureGuideUrl(storeId: string, productId: string, locale = 'en_US'): string {
  return `https://www.zara.com/itxrest/4/catalog/store/${storeId}/product/${productId}/size-measure-guide?locale=${locale}`;
}

export const zaraAdapter: RetailerAdapter = {
  id: 'zara',
  name: 'Zara',
  hostnames: ['zara.com'],

  selectedColor(_doc: Document): string | null {
    const payload = viewPayload();
    return payload?.product?.detail?.colors?.[0]?.id ?? null;
  },

  /**
   * Fetch the measure guide.
   *
   * Same-origin from the content script and with credentials, because this is
   * Zara's own endpoint on Zara's own page — the backend has no session for it
   * and would read as bot traffic.
   */
  async fetchSizeChart(context: AdapterContext): Promise<SizeChart | null> {
    const payload = viewPayload();

    const { storeId, derived } = resolveStoreId(payload);
    if (!derived) {
      console.warn(
        `[slip/zara] Could not read store id from window.zara.viewPayload; falling back to ` +
          `${FALLBACK_STORE_ID} (US). Measurements may be for the wrong region.`,
      );
    }

    const skus = context.product.colorways.flatMap((c) => (c.colorId ? [c.colorId] : []));
    const productId = resolveProductId(payload, context.url, skus);

    if (!productId) {
      console.warn('[slip/zara] Could not determine product id; skipping measure guide.');
      return null;
    }

    let response: Response;
    try {
      response = await fetch(measureGuideUrl(storeId, productId), {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
    } catch (e) {
      console.warn('[slip/zara] measure-guide request failed:', e);
      return null;
    }

    if (!response.ok) {
      console.warn(`[slip/zara] measure-guide returned HTTP ${response.status}`);
      return null;
    }

    let body: ZaraMeasureGuideResponse;
    try {
      body = (await response.json()) as ZaraMeasureGuideResponse;
    } catch {
      console.warn('[slip/zara] measure-guide returned unparseable JSON');
      return null;
    }

    const unknownZones = new Set<string>();
    const chart = chartFromMeasureGuide(body, guessGarmentType(context.product.title), (zone) =>
      unknownZones.add(zone),
    );

    if (unknownZones.size > 0) {
      // Loud on purpose: an unmapped zone is a real measurement we are throwing
      // away, and this message is what tells us the name to add.
      console.warn(
        `[slip/zara] Unmapped measurement zones: ${[...unknownZones].join(', ')}. ` +
          'Add them to ZONE_TO_MEASUREMENT in adapters/zara.ts',
      );
    }

    return chart;
  },
};
