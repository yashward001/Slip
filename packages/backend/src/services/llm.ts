import type { SizeChart } from '@slip/shared';
import { env, hasLlmCredentials } from '../env.js';

/**
 * LLM size-chart parser — STUBBED.
 *
 * This is the fallback for the `resolveAdapter() === null` path: a retailer we
 * have no adapter for, or an adapter whose `extractSizeChart` came back null.
 * The content script ships the raw HTML of the region it believes holds the
 * chart, and this service turns it into a normalised `SizeChart`.
 *
 * Deliberately a separate service from `youcam.ts` — different vendor,
 * different key, different failure modes.
 *
 * TODO(llm): implement.
 *   [ ] Strip the HTML to text/table structure before sending — raw PDP HTML
 *       is mostly script tags and will blow the context window and the bill.
 *   [ ] Use structured output (tool use / JSON schema) keyed to `SizeChart`
 *       rather than parsing prose out of a completion.
 *   [ ] Return low confidence rather than a guess when `basis` (body vs.
 *       garment measurements) is not stated on the page. Guessing basis
 *       inverts fit verdicts — see estimateFit's notes.
 *   [ ] Cache by (productUrl, html hash). Charts are per-product-line, so the
 *       hit rate should be high and this call is the expensive one.
 */

export interface ParseSizeChartInput {
  html: string;
  productUrl: string;
  garmentTypeHint?: string;
}

export interface ParseSizeChartResult {
  sizeChart: SizeChart | null;
  /** 0–1. Low confidence should surface in the UI, not be silently trusted. */
  confidence: number;
}

/** True when the server has an LLM key configured. */
export function isConfigured(): boolean {
  return hasLlmCredentials;
}

/**
 * Extract a normalised size chart from raw product-page HTML.
 *
 * TODO(llm): implement using `env.ANTHROPIC_API_KEY` and `env.LLM_MODEL`.
 */
export async function parseSizeChartFromHtml(
  _input: ParseSizeChartInput,
): Promise<ParseSizeChartResult> {
  void env;
  throw new Error('not implemented');
}
