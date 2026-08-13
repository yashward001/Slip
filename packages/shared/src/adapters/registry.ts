import type { AdapterContext, RetailerAdapter } from './types.js';
import type { Product, SizeChart } from '../types/product.js';
import { extractProductFromDocument } from '../extract/product-group.js';
import { hasProductGroup } from '../extract/jsonld.js';
import { zaraAdapter } from './zara.js';
import { hmAdapter } from './hm.js';
import { sheinAdapter } from './shein.js';

/** Every retailer Slip knows about. Add new ones here. */
export const adapters: readonly RetailerAdapter[] = [zaraAdapter, hmAdapter, sheinAdapter];

/** Strip a leading `www.` and lowercase, so 'WWW.Zara.com' → 'zara.com'. */
function normaliseHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

/**
 * Find the adapter for a hostname.
 *
 * Matches exact hostnames and subdomains — a registered 'zara.com' also claims
 * 'www.zara.com' and 'm.zara.com'.
 *
 * Returning `null` no longer means "we cannot handle this page". Tier 1 is
 * retailer-agnostic, so an unknown host still works if it publishes a
 * ProductGroup; a null here only means there is no retailer-specific
 * enrichment available.
 */
export function resolveAdapter(hostname: string): RetailerAdapter | null {
  const host = normaliseHostname(hostname);

  for (const adapter of adapters) {
    for (const claimed of adapter.hostnames) {
      const target = normaliseHostname(claimed);
      if (host === target || host.endsWith(`.${target}`)) {
        return adapter;
      }
    }
  }

  return null;
}

/**
 * Resolve an adapter from a full URL. Returns `null` on an unparseable URL
 * as well as an unsupported host — callers treat both the same way.
 */
export function resolveAdapterForUrl(url: string): RetailerAdapter | null {
  try {
    return resolveAdapter(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** Flat list of every hostname any adapter claims. Used to build MV3 matches. */
export function supportedHostnames(): string[] {
  return adapters.flatMap((a) => a.hostnames);
}

/**
 * Whether this page is a product page.
 *
 * A retailer adapter may narrow the check, but publishing a ProductGroup with
 * variants counts on its own. That fallback is what makes an unsupported
 * retailer work the moment the user grants a host permission — no adapter
 * required.
 */
export function matchesProductPage(doc: Document, adapter: RetailerAdapter | null): boolean {
  if (adapter?.matchesProductPage) return adapter.matchesProductPage(doc);
  return hasProductGroup(doc);
}

/** What the tiered pipeline produced, and how. */
export interface ExtractionResult {
  product: Product | null;
  /** Which tiers contributed. Surfaced for debugging bad extractions. */
  trace: {
    adapterId: string | null;
    tier1: 'ok' | 'no_product_group';
    sizeChart: 'adapter_sync' | 'adapter_fetch' | 'derived_from_size_label' | 'none';
  };
}

/**
 * Run the tiered extraction pipeline.
 *
 * Tier 1 (generic JSON-LD) produces the product. Tier 2 (the retailer adapter)
 * only fills gaps — in practice the size chart. Tier 3, the LLM fallback, is
 * the caller's job when this returns no chart.
 *
 * Ordering note: a chart derived from numeric size labels (`"32/32"`) is a
 * *fallback*, not a preference. It was briefly the other way round, on the
 * reasoning that a W/L label states body measurements with no basis ambiguity.
 * The captured H&M size guide settles it: that endpoint returns waist, low hip
 * AND inseam, as ranges, with basis stated in its own copy. Strictly more
 * information than the two numbers in the label, so it wins — and the derived
 * chart remains a good answer when the endpoint fails.
 */
export async function extractProduct(doc: Document, url: string): Promise<ExtractionResult> {
  const adapter = resolveAdapterForUrl(url);

  const product = extractProductFromDocument(doc, {
    productUrl: url,
    retailer: adapter?.id ?? 'generic',
    preferredColor: adapter?.selectedColor?.(doc) ?? null,
  });

  if (!product) {
    return {
      product: null,
      trace: { adapterId: adapter?.id ?? null, tier1: 'no_product_group', sizeChart: 'none' },
    };
  }

  // Retailer-specific image knowledge beats the generic URL heuristics, and
  // this is what decides whether lower-body try-on can run at all.
  if (adapter?.rankImages) {
    product.imageCandidates = adapter.rankImages(product.imageCandidates, doc);
    product.modelWornImageUrl = product.imageCandidates[0]?.url ?? product.modelWornImageUrl;
  }

  // Tier 1 may already have derived a chart from numeric size labels. Keep it
  // as the fallback, but let a real retailer chart replace it.
  const derived = product.sizeChart;
  let sizeChartSource: ExtractionResult['trace']['sizeChart'] =
    derived?.source === 'derived-from-size-label' ? 'derived_from_size_label' : 'none';

  const context: AdapterContext = { doc, url, product };
  let chart: SizeChart | null = null;

  if (adapter?.extractSizeChart) {
    chart = adapter.extractSizeChart(doc);
    if (chart) sizeChartSource = 'adapter_sync';
  }

  if (!chart && adapter?.fetchSizeChart) {
    try {
      chart = await adapter.fetchSizeChart(context);
      if (chart) sizeChartSource = 'adapter_fetch';
    } catch (e) {
      // A failed enrichment must not lose the product tier 1 already found.
      console.warn(`[slip/${adapter.id}] size chart fetch failed:`, e);
    }
  }

  // Adapter chart wins; the derived one stays if the adapter found nothing.
  if (chart) {
    product.sizeChart = { ...chart, retailerId: chart.retailerId ?? adapter?.id };
  }

  return {
    product,
    trace: { adapterId: adapter?.id ?? null, tier1: 'ok', sizeChart: sizeChartSource },
  };
}
