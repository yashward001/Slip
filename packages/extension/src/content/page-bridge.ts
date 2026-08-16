/**
 * Reads the retailer's own page globals and relays them to the content script.
 *
 * ## Why this file has to exist
 *
 * Content scripts run in an **isolated world**: they share the DOM with the
 * page but get a completely separate JavaScript context. `window.zara` exists
 * for the page's own code and is invisible to us, so the Zara adapter's read of
 * `window.zara.viewPayload` always came back undefined — silently falling back
 * to the US store id on every locale, which yields size measurements for the
 * wrong region.
 *
 * This script is declared with `world: 'MAIN'`, so it runs *in the page's*
 * context and can see those globals. It relays what we need over
 * `window.postMessage`, the one channel both worlds share.
 *
 * ## What it must not do
 *
 * Anything in this file is running in the retailer's own context with the
 * retailer's privileges. It reads two ids and posts them. It touches no
 * extension API, holds no credential, and never sends anything outward — a
 * MAIN-world script is the last place any of that belongs.
 */

const REQUEST = 'SLIP_REQUEST_PAGE_GLOBALS';
const RESPONSE = 'SLIP_PAGE_GLOBALS';

interface ZaraPageGlobals {
  storeId?: string;
  /** Colour-level product ids, keyed by the page's own colour id. */
  colorProductIds?: Record<string, string>;
  extraInfo?: Record<string, unknown>;
}

/** Read Zara's view payload, tolerating every shape it might not have. */
function readZara(): ZaraPageGlobals | null {
  const payload = (
    window as unknown as {
      zara?: {
        viewPayload?: {
          product?: {
            detail?: { colors?: Array<{ id?: string; productId?: number | string }> };
            extraInfo?: Record<string, unknown>;
          };
          clientAppConfig?: { store?: { id?: number | string } };
          store?: { id?: number | string };
          analyticsData?: { storeId?: number | string };
        };
      };
    }
  ).zara?.viewPayload;

  if (!payload) return null;

  const storeId =
    payload.clientAppConfig?.store?.id ?? payload.store?.id ?? payload.analyticsData?.storeId;

  const colorProductIds: Record<string, string> = {};
  for (const color of payload.product?.detail?.colors ?? []) {
    if (color.id && color.productId != null) colorProductIds[color.id] = String(color.productId);
  }

  return {
    ...(storeId != null ? { storeId: String(storeId) } : {}),
    ...(Object.keys(colorProductIds).length > 0 ? { colorProductIds } : {}),
    ...(payload.product?.extraInfo ? { extraInfo: payload.product.extraInfo } : {}),
  };
}

function post(): void {
  window.postMessage({ source: RESPONSE, zara: readZara() }, window.location.origin);
}

// Answer on request — the content script asks when it is ready to extract.
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if ((event.data as { source?: string } | null)?.source !== REQUEST) return;
  post();
});

// Also announce once, in case the page globals are already populated and the
// content script is listening before it asks.
post();
