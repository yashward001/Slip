/**
 * Tier 1 — schema.org JSON-LD extraction.
 *
 * Retailer-agnostic, and the reason this project is not a pile of per-site
 * scrapers. H&M and Zara both publish the same standard shape, as does much of
 * the rest of e-commerce, so one correct implementation here covers far more
 * ground than any number of bespoke DOM selectors.
 *
 * The type on a retailer product page is **`ProductGroup`**, not `Product` —
 * the group carries `hasVariant`, one entry per (colour, size) combination.
 * (Not to be confused with Slip's own `Product` type, which is what this
 * module *produces*.)
 */

/** A raw JSON-LD node. Deliberately loose — pages publish all sorts. */
export type JsonLdNode = Record<string, unknown>;

/** Read the `@type` of a node, which may be a string or an array of strings. */
export function typeOf(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  const raw = (node as JsonLdNode)['@type'];
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw)) return raw.filter((t): t is string => typeof t === 'string');
  return [];
}

function isObject(value: unknown): value is JsonLdNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse every JSON-LD block on the page into a flat list of nodes.
 *
 * A page carries several blocks — BreadcrumbList, Organization, WebSite, and
 * somewhere among them the ProductGroup. Each block may itself be a bare
 * object, a top-level array, or a `@graph` wrapper, so all three are flattened
 * here rather than at every call site.
 *
 * A malformed block is skipped, not thrown on: one retailer shipping broken
 * JSON must not stop us reading the block next to it.
 */
export function parseJsonLdBlocks(doc: Document): JsonLdNode[] {
  const nodes: JsonLdNode[] = [];

  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');

  for (const script of Array.from(scripts)) {
    const text = script.textContent?.trim();
    if (!text) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Malformed block — skip it and keep reading the others.
      continue;
    }

    collect(parsed, nodes);
  }

  return nodes;
}

/** Flatten arrays and `@graph` wrappers into the node list. */
function collect(value: unknown, out: JsonLdNode[], depth = 0): void {
  // Guard against pathological nesting; real documents are 2–3 deep.
  if (depth > 6) return;

  if (Array.isArray(value)) {
    for (const entry of value) collect(entry, out, depth + 1);
    return;
  }

  if (!isObject(value)) return;

  out.push(value);

  const graph = value['@graph'];
  if (graph) collect(graph, out, depth + 1);
}

/** A variant as published in `hasVariant`. */
export interface JsonLdVariant {
  sku?: string;
  name?: string;
  color?: string;
  size?: string;
  image?: string | string[];
  offers?: JsonLdOffer | JsonLdOffer[];
  [key: string]: unknown;
}

export interface JsonLdOffer {
  price?: number | string;
  priceCurrency?: string;
  availability?: string;
  url?: string;
  [key: string]: unknown;
}

/** A ProductGroup as published by the retailer. */
export interface JsonLdProductGroup {
  name?: string;
  description?: string;
  brand?: { name?: string } | string;
  productGroupID?: string;
  material?: string;
  variesBy?: string[];
  audience?: { suggestedGender?: string };
  hasVariant?: JsonLdVariant[];
  additionalProperty?: unknown;
  [key: string]: unknown;
}

/**
 * Find the page's ProductGroup.
 *
 * Requires `hasVariant` to be a non-empty array rather than trusting `@type`
 * alone: some pages publish a stub ProductGroup in a breadcrumb or a related-
 * items carousel, and picking that one yields a product with no sizes.
 *
 * Falls back to a bare `Product` with variants, since a few retailers type the
 * group as Product while still shipping `hasVariant`.
 */
export function findProductGroup(nodes: JsonLdNode[]): JsonLdProductGroup | null {
  const withVariants = nodes.filter((node) => {
    const variants = node['hasVariant'];
    return Array.isArray(variants) && variants.length > 0;
  });

  const group = withVariants.find((node) => typeOf(node).includes('ProductGroup'));
  if (group) return group as JsonLdProductGroup;

  const productWithVariants = withVariants.find((node) => typeOf(node).includes('Product'));
  if (productWithVariants) return productWithVariants as JsonLdProductGroup;

  return null;
}

/**
 * Whether this document looks like a product page to the generic tier.
 *
 * This is what lets an unsupported retailer work without a bespoke adapter:
 * if the page publishes a ProductGroup with variants, we can extract from it
 * regardless of whether anyone has written selectors for that site.
 */
export function hasProductGroup(doc: Document): boolean {
  return findProductGroup(parseJsonLdBlocks(doc)) !== null;
}

/** Normalise `image` — retailers publish either a string or an array. */
export function imagesOf(variant: JsonLdVariant): string[] {
  const raw = variant.image;
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw)) return raw.filter((i): i is string => typeof i === 'string');
  return [];
}

/** Normalise `offers` — may be a single object or an array. */
export function offersOf(variant: JsonLdVariant): JsonLdOffer[] {
  const raw = variant.offers;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

/**
 * Whether a variant is purchasable.
 *
 * schema.org availability is a URL (`https://schema.org/InStock`), but some
 * retailers emit the bare token, so both are matched. An absent `availability`
 * is treated as in stock: dropping a variant because the retailer omitted an
 * optional field would silently shrink the size list.
 */
export function isAvailable(variant: JsonLdVariant): boolean {
  const offers = offersOf(variant);
  if (offers.length === 0) return true;

  return offers.some((offer) => {
    if (!offer.availability) return true;
    const value = String(offer.availability);
    return (
      value.endsWith('/InStock') || value === 'InStock' || value.endsWith('/LimitedAvailability')
    );
  });
}

/** First numeric price across a variant's offers. */
export function priceOf(variant: JsonLdVariant): { price: number | null; currency: string | null } {
  for (const offer of offersOf(variant)) {
    const price = typeof offer.price === 'string' ? Number.parseFloat(offer.price) : offer.price;
    if (typeof price === 'number' && Number.isFinite(price)) {
      return { price, currency: offer.priceCurrency ?? null };
    }
  }
  return { price: null, currency: null };
}

/** Brand name, whether published as a string or an object. */
export function brandOf(group: JsonLdProductGroup): string | null {
  if (typeof group.brand === 'string') return group.brand;
  if (group.brand && typeof group.brand === 'object' && 'name' in group.brand) {
    return group.brand.name ?? null;
  }
  return null;
}
