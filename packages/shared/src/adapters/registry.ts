import type { RetailerAdapter } from './types.js';
import { zaraAdapter } from './zara.js';
import { hmAdapter } from './hm.js';
import { sheinAdapter } from './shein.js';

/** Every adapter Slip knows about. Add new retailers here. */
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
 * Returns `null` for unsupported retailers, and that null is load-bearing: it
 * is the branch that hands the page to the `/parse-size-chart` LLM fallback
 * instead of failing. Callers must handle it rather than assert non-null.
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
