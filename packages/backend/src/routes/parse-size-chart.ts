import { Hono } from 'hono';
import { z } from 'zod';
import type { ParseSizeChartResponse } from '@slip/shared';
import { badRequest, describeValidationFailure, errorResponse } from '../lib/errors.js';
import { parseSizeChartFromHtml } from '../services/llm.js';

/**
 * Size-chart LLM fallback — tier 3.
 *
 * The `resolveAdapter() === null` path: a retailer nobody has written an
 * adapter for, or an adapter whose own chart lookup came back empty.
 *
 * ## It returns null rather than inventing a chart
 *
 * This route previously answered with a hardcoded t-shirt chart tagged
 * `source: 'llm-fallback'` and `confidence: 0.5`. A jeans page at an
 * unsupported retailer therefore received a chart for a completely different
 * garment, and the fit engine — which has no way to know — computed verdicts
 * against it. Every other guard in this project exists to stop confidently
 * wrong verdicts; fabricating the input defeats all of them at once.
 *
 * A null chart is a fine outcome. The side panel simply cannot offer a fit
 * estimate for that page, which is true, and try-on still works.
 */
export const parseSizeChartRoute = new Hono();

const parseRequestSchema = z.object({
  // Guard rail: PDP HTML is huge and the LLM call is the expensive one.
  html: z.string().min(1).max(500_000),
  productUrl: z.string().url(),
  garmentTypeHint: z.string().optional(),
});

/** POST /parse-size-chart */
parseSizeChartRoute.post('/', async (c) => {
  const parsed = parseRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(
      c,
      'invalid_parse_request',
      describeValidationFailure(parsed.error),
    );
  }

  try {
    const result = await parseSizeChartFromHtml(parsed.data);

    if (result.reason) {
      // Not an error — most pages genuinely have no chart. Logged so a wave of
      // "no chart found" on a retailer that clearly has one is visible.
      console.info(`[parse-size-chart] ${parsed.data.productUrl}: ${result.reason}`);
    }

    const body: ParseSizeChartResponse = {
      sizeChart: result.sizeChart,
      confidence: result.confidence,
    };

    return c.json(body);
  } catch (e) {
    // A failed extraction must not read as "this page has no chart" — that
    // would be indistinguishable from a confident null.
    return errorResponse(c, 502, 'parse_failed', (e as Error).message);
  }
});
