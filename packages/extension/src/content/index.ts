import { resolveAdapterForUrl } from '@slip/shared';
import { onMessage, sendToRuntime } from '../lib/messages.js';

/**
 * Content script.
 *
 * The thin end of the system: it scrapes the DOM and forwards what it finds.
 * No API keys, no fit math, no network calls to anything but our own backend
 * (and even that goes through the side panel). Scraping logic itself lives in
 * `@slip/shared/adapters` so the backend can reuse it.
 */

/** Re-scan the page and broadcast whatever the adapter finds. */
function scan(): void {
  const adapter = resolveAdapterForUrl(location.href);

  // Null means an unsupported retailer. The manifest's content-script matches
  // are generated from the same registry, so this should be rare — but a
  // redirect can land us somewhere unclaimed.
  if (!adapter) {
    sendToRuntime({ type: 'PRODUCT_CLEARED' });
    return;
  }

  if (!adapter.matchesProductPage(document)) {
    sendToRuntime({ type: 'PRODUCT_CLEARED' });
    return;
  }

  const product = adapter.extractProduct(document);
  if (!product) {
    sendToRuntime({ type: 'PRODUCT_CLEARED' });
    return;
  }

  sendToRuntime({ type: 'PRODUCT_DETECTED', product, adapterId: adapter.id });

  const sizeChart = adapter.extractSizeChart(document);
  if (sizeChart) {
    sendToRuntime({ type: 'SIZE_CHART_FOUND', sizeChart });
  } else {
    // The LLM fallback path. TODO(content): narrow this to the region likely to
    // hold the chart instead of shipping the whole body — /parse-size-chart
    // caps the payload at 500KB and the LLM call is the expensive one.
    sendToRuntime({
      type: 'SIZE_CHART_MISSING',
      html: document.body.innerHTML.slice(0, 400_000),
      productUrl: location.href,
    });
  }
}

onMessage((message) => {
  switch (message.type) {
    case 'REQUEST_RESCAN':
    case 'REQUEST_SIZE_CHART':
      scan();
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
    scan();
  }
});
observer.observe(document.body, { childList: true, subtree: true });

scan();
