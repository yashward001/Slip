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
    /** PARENT product id. NOT the id the measure-guide endpoint accepts. */
    id?: number | string;
    detail?: {
      colors?: Array<{
        id?: string;
        name?: string;
        /** Colour-level id — this is what the measure guide keys on. */
        productId?: number | string;
      }>;
    };
    extraInfo?: Record<string, unknown>;
  };
  clientAppConfig?: { store?: { id?: number | string } };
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
 * Tops and bottoms are both captured from live payloads, and they share not one
 * zone name while reusing all five zoneId letters. That is the case that proves
 * the point: `zoneId` "A" is chest on a tee and waist on a jean.
 *
 * An unmapped zone is logged rather than dropped, so an unseen garment family
 * tells us the names to add instead of failing quietly.
 */
const ZONE_TO_MEASUREMENT: Record<string, MeasurementKey | null> = {
  // --- Tops (captured) ---
  'zone-name-chest': 'chest',
  'zone-name-front-length': 'length',
  'zone-name-sleeve-length': 'sleeve',
  'zone-name-back-width': 'shoulder',
  /**
   * Arm width — deliberately excluded from verdicts, not merely unmapped.
   *
   * 21.5 cm at size S. If that is a flat half-circumference it doubles to a
   * 43 cm bicep, which is plausible-but-large for a size S tee; if it is an
   * absolute width it is something else entirely. The data does not settle it,
   * and a wrong factor here would feed a wrong ease into a real verdict. It
   * stays out until someone measures a garment.
   */
  'zone-name-arm-width': null,

  // --- Bottoms (captured) ---
  // Note the vocabulary is entirely different from tops while reusing the same
  // zoneId letters A–E, which is exactly why this map is keyed on
  // tableTitleZone. Keying on zoneId would map waist to chest.
  'zone-name-waist': 'waist',
  'zone-name-hips': 'hip',
  'zone-name-front-length-lower': 'length',
  // Rises are absolute and have no counterpart in our body model.
  'zone-name-front-rise': null,
  'zone-name-back-rise': null,

  // --- Unverified: plausible names not yet seen in a captured payload ---
  'zone-name-hip': 'hip',
  'zone-name-inside-leg': 'inseam',
  'zone-name-inseam': 'inseam',
  'zone-name-total-length': 'length',
  'zone-name-leg-opening': null,
};

/**
 * Measurements published as a flat half-width that must be doubled to become a
 * body-comparable circumference.
 *
 * Only girth measures. Back width, sleeve length, front length and the rises
 * are already full linear measurements — doubling those would be worse than
 * not doubling at all, so this is deliberately a per-measurement set rather
 * than a flag.
 *
 * Confirmed empirically against captured bottoms data. LOOSE FIT JEANS:
 *
 *   size 28 — flat waist 37.0 × 2 = 74 cm vs a 28in (71.1 cm) nominal body
 *             waist, so ~3 cm ease. Correct for a jean.
 *   size 36 — 49.0 × 2 = 98 cm vs 91.4 cm nominal, ~6.6 cm ease on a loose fit.
 *
 * Meanwhile front-length-lower is 104.5 cm and both rises are ~31–39 cm:
 * obviously absolute lengths, and obviously not to be doubled.
 */
const DOUBLED_WHEN_FLAT: ReadonlySet<MeasurementKey> = new Set<MeasurementKey>([
  'chest',
  'waist',
  'hip',
]);

/** US store. Used only when the page globals cannot be read. */
const FALLBACK_STORE_ID = '11719';

/**
 * Ids relayed from the page's own context.
 *
 * A content script cannot read `window.zara` — it runs in an isolated world
 * with a separate JS context, so the page's globals are invisible to it. The
 * extension's MAIN-world bridge reads them and writes them here.
 */
export interface RelayedZaraGlobals {
  storeId?: string;
  /** Colour-level product ids, keyed by the page's colour id. */
  colorProductIds?: Record<string, string>;
  extraInfo?: Record<string, unknown>;
}

let relayed: RelayedZaraGlobals | null = null;

/** Called by the content script once the MAIN-world bridge replies. */
export function setRelayedZaraGlobals(globals: RelayedZaraGlobals | null): void {
  relayed = globals;
}

/**
 * Read the page globals.
 *
 * Prefers what the bridge relayed. Falls back to a direct read for the case
 * where this code somehow runs in the page's own context (tests, or a future
 * MAIN-world execution) — direct access is correct there and costs nothing.
 */
function viewPayload(): ZaraViewPayload | null {
  if (relayed) {
    return {
      ...(relayed.storeId != null ? { clientAppConfig: { store: { id: relayed.storeId } } } : {}),
      product: {
        detail: {
          colors: Object.entries(relayed.colorProductIds ?? {}).map(([id, productId]) => ({
            id,
            productId,
          })),
        },
        ...(relayed.extraInfo ? { extraInfo: relayed.extraInfo } : {}),
      },
    };
  }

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
  // clientAppConfig is where the live page actually carries it; the others are
  // kept as fallbacks in case the shape differs by locale.
  const fromStore =
    payload?.clientAppConfig?.store?.id ?? payload?.store?.id ?? payload?.analyticsData?.storeId;
  if (fromStore != null) return { storeId: String(fromStore), derived: true };
  return { storeId: FALLBACK_STORE_ID, derived: false };
}

/**
 * Colour-level product id.
 *
 * **Not `product.id`.** That is the parent, and passing it returns no chart —
 * on the LOOSE FIT JEANS page the parent is 556140702 while the four
 * colourways carry their own ids (556169732, 556169729, …) at
 * `product.detail.colors[].productId`. The measure guide is per colourway,
 * which is also why it must be re-fetched when the selected colour changes.
 *
 * Sources, most reliable first: the colour entry in the page global, the
 * `?v1=` query param, and the prefix of a variant SKU (`550329804-422-2`).
 */
export function resolveProductId(
  payload: ZaraViewPayload | null,
  url: string,
  skus: string[] = [],
  selectedColorId?: string | null,
): string | null {
  const colors = payload?.product?.detail?.colors ?? [];

  if (colors.length > 0) {
    const match = selectedColorId ? colors.find((c) => c.id === selectedColorId) : colors[0];
    if (match?.productId != null) return String(match.productId);
  }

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
    const colors = payload?.product?.detail?.colors;
    return colors?.[0]?.name ?? colors?.[0]?.id ?? null;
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
        `[slip/zara] No store id relayed from the page; falling back to ` +
          `${FALLBACK_STORE_ID} (US). Measurements may be for the wrong region. ` +
          `Check that the MAIN-world page bridge is running on this host.`,
      );
    }

    // The chart is per colourway, so this must follow the selected colour.
    const selected = context.product.colorways.find(
      (c) => c.key === context.product.selectedColorwayKey,
    );
    const skus = context.product.colorways.flatMap((c) => (c.articleId ? [c.articleId] : []));
    const productId = resolveProductId(payload, context.url, skus, selected?.colorId ?? null);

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
