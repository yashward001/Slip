import {
  extractProduct,
  matchesProductPage,
  resolveAdapterForUrl,
  setRelayedZaraGlobals,
  type RelayedZaraGlobals,
} from '@slip/shared';
import { onMessage, sendToRuntime } from '../lib/messages.js';

/**
 * Content script.
 *
 * The thin end of the system: it runs the extraction pipeline and forwards
 * what it finds. No API keys, no fit math, no calls to our backend — the side
 * panel owns those.
 *
 * The one network call made here is a retailer's *own* endpoint (Zara's
 * measure guide), which has to run in this context because it needs to be
 * same-origin and carry the user's existing session. The backend has neither.
 */

let scanning = false;

/**
 * Ask the MAIN-world bridge for the page's own globals.
 *
 * We cannot read `window.zara` from here — a content script gets its own JS
 * context, so the page's variables are invisible even though the DOM is shared.
 * `page-bridge.ts` runs in the page's context and answers over postMessage.
 *
 * Resolves to `null` on timeout rather than rejecting: the adapter has a
 * documented fallback, and a slow or absent bridge must not block extraction.
 */
function requestPageGlobals(timeoutMs = 500): Promise<RelayedZaraGlobals | null> {
  return new Promise((resolve) => {
    let settled = false;

    const finish = (globals: RelayedZaraGlobals | null): void => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onReply);
      clearTimeout(timer);
      resolve(globals);
    };

    const onReply = (event: MessageEvent): void => {
      // Same-window only. Anything from a frame or another origin is not ours.
      if (event.source !== window) return;
      const data = event.data as { source?: string; zara?: RelayedZaraGlobals | null } | null;
      if (data?.source !== 'SLIP_PAGE_GLOBALS') return;
      finish(data.zara ?? null);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener('message', onReply);
    window.postMessage({ source: 'SLIP_REQUEST_PAGE_GLOBALS' }, window.location.origin);
  });
}

/** Run the tiered extraction and broadcast the result. */
async function scan(): Promise<void> {
  // A MutationObserver on a retailer SPA fires constantly; without this a
  // slow tier-2 fetch would pile up behind every DOM change.
  if (scanning) return;
  scanning = true;

  try {
    const adapter = resolveAdapterForUrl(location.href);

    // Tier 1 is retailer-agnostic, so an unclaimed host still gets a real
    // check — publishing a ProductGroup is enough to count as a product page.
    if (!matchesProductPage(document, adapter)) {
      sendToRuntime({ type: 'PRODUCT_CLEARED' });
      return;
    }

    // Must happen before extraction: the Zara adapter reads the store id from
    // these to build its measure-guide URL, and the wrong store id silently
    // returns measurements for the wrong region.
    setRelayedZaraGlobals(await requestPageGlobals());

    const { product, trace } = await extractProduct(document, location.href);

    if (!product) {
      // No ProductGroup at all — hand the page to the LLM fallback rather than
      // giving up, since some retailers publish no structured data.
      sendToRuntime({
        type: 'SIZE_CHART_MISSING',
        html: document.body.innerHTML.slice(0, 400_000),
        productUrl: location.href,
      });
      sendToRuntime({ type: 'PRODUCT_CLEARED' });
      return;
    }

    sendToRuntime({
      type: 'PRODUCT_DETECTED',
      product,
      adapterId: trace.adapterId ?? 'generic',
    });

    if (product.sizeChart) {
      sendToRuntime({ type: 'SIZE_CHART_FOUND', sizeChart: product.sizeChart });
    } else {
      // Tier 3. TODO(content): narrow this to the region likely to hold the
      // chart — /parse-size-chart caps the payload at 500KB and the LLM call
      // is the expensive one.
      sendToRuntime({
        type: 'SIZE_CHART_MISSING',
        html: document.body.innerHTML.slice(0, 400_000),
        productUrl: location.href,
      });
    }
  } finally {
    scanning = false;
  }
}

onMessage((message) => {
  switch (message.type) {
    case 'REQUEST_RESCAN':
    case 'REQUEST_SIZE_CHART':
      void scan();
      break;
    case 'HIGHLIGHT_SIZE':
      // TODO(content): reflect the panel's size selection on the page itself.
      break;
    default:
      break;
  }
});

// Retailers are SPAs — a route change swaps the product without a page load,
// so a one-shot scan on injection is not enough.
let lastUrl = location.href;
const observer = new MutationObserver(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    void scan();
  }
});
observer.observe(document.body, { childList: true, subtree: true });

void scan();
